import type { SavedDetails } from "@/lib/events/answerDetails";
import { asksWithGoing, COUNTS_COLUMNS, type CountsRow } from "@/lib/events/headCounts";
import type { EveryDateAnswer } from "@/lib/events/everyDate";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import type { Event } from "@/lib/types";

/** What List shows of the answers for every date. */
export interface EveryDateRead {
  /** The viewer's household's; null when they couldn't be read. */
  answers: readonly EveryDateAnswer[] | null;
  /** The events that ask for anything on a Going answer, so Going to every date opens their page. */
  askingIds: readonly string[];
}

export const NO_EVERY_DATE_READ: EveryDateRead = { answers: [], askingIds: [] };

const answersOf = (supabase: Awaited<ReturnType<typeof createClient>>, eventIds: string[]) =>
  fetchAll<EveryDateAnswer, { code: string }>((from, to) =>
    supabase
      .rpc("my_household_every_date", { _event_ids: eventIds })
      .order("event_id")
      .order("profile_id")
      .range(from, to),
  );

/** Read as the signed-in person. An event cancelled whole takes no answer for every date, so it is left out. Questions that couldn't be read count as asked: the page then shows what there is. */
export async function getEveryDateRead(
  events: readonly Pick<
    Event,
    | "id"
    | "series_id"
    | "group_id"
    | "recurrence_frequency"
    | "event_cancelled_at"
    | "is_rsvp_enabled"
    | "ask_head_counts"
    | "allow_others"
    | "others_limit"
    | "ask_childcare"
    | "ask_food_needs"
  >[],
): Promise<EveryDateRead> {
  const repeating = events.filter((e) => !e.series_id && e.recurrence_frequency && e.is_rsvp_enabled && !e.event_cancelled_at);
  if (repeating.length === 0) return NO_EVERY_DATE_READ;

  const supabase = await createClient();
  const [answers, questions] = await Promise.all([
    answersOf(
      supabase,
      repeating.map((e) => e.id),
    ),
    fetchAll((from, to) =>
      supabase
        .from("event_questions")
        .select("id, event_id, events!inner(group_id)")
        .in("events.group_id", [...new Set(repeating.map((e) => e.group_id))])
        .order("id")
        .range(from, to),
    ),
  ]);
  if (answers.error) logError("Failed to load the household's answers for every date", answers.error);
  if (questions.error) logError("Failed to load which repeating events ask a question", questions.error);
  const asked = questions.data && new Set(questions.data.map((q) => q.event_id));
  return {
    answers: answers.data,
    askingIds: repeating.filter((e) => !asked || asked.has(e.id) || e.ask_food_needs || asksWithGoing(e)).map((e) => e.id),
  };
}

/** What the viewer's household has saved for every date of one event, for its page. */
export interface EveryDateSaved {
  answers: readonly EveryDateAnswer[];
  /** The sets the viewer can read: their household's, or their own. */
  counts: readonly CountsRow[];
  /** The viewer's own words and answers, and their household's others' choices. */
  details: SavedDetails;
}

/** Null when any of it couldn't be read. */
export async function getEveryDateSaved(eventId: string, viewerId: string): Promise<EveryDateSaved | null> {
  const supabase = await createClient();
  // A host may read everyone's: only the viewer's own belong in their form.
  const [answers, notes, shorts, food, choices, counts, others] = await Promise.all([
    answersOf(supabase, [eventId]),
    supabase.from("event_series_notes").select("note").eq("event_id", eventId).eq("profile_id", viewerId),
    supabase.from("event_series_short_answers").select("question_id, answer").eq("event_id", eventId).eq("profile_id", viewerId),
    supabase.from("event_series_food_needs").select("food_needs").eq("event_id", eventId).eq("profile_id", viewerId),
    supabase.from("event_series_choice_answers").select("question_id, choice_id").eq("event_id", eventId).eq("profile_id", viewerId),
    // The viewer's household's only, for a host too.
    supabase.from("event_series_counts").select(COUNTS_COLUMNS).eq("event_id", eventId),
    supabase
      .from("event_series_others_choices")
      .select("choice_id, people, event_series_counts!inner(event_id)")
      .eq("event_series_counts.event_id", eventId),
  ]);
  const failed = [answers, notes, shorts, food, choices, counts, others].flatMap(({ error }) => (error ? [error] : []));
  for (const error of failed) logError("Failed to load what was said for every date", error, { ids: { event: eventId } });
  if (failed.length > 0) return null;
  const [foodNeeds] = food.data ?? [];
  return {
    answers: answers.data ?? [],
    counts: counts.data ?? [],
    details: {
      note: notes.data?.[0]?.note ?? "",
      shortAnswers: Object.fromEntries((shorts.data ?? []).map((a) => [a.question_id, a.answer])),
      foodNeeds: foodNeeds ? (foodNeeds.food_needs ?? "") : null,
      choices: Object.fromEntries((choices.data ?? []).map((a) => [a.question_id, a.choice_id])),
      others: Object.fromEntries((others.data ?? []).map((o) => [o.choice_id, o.people])),
    },
  };
}
