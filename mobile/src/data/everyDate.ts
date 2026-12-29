import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { detailsRefusal, type SavedDetails } from "@/shared/answerDetails";
import { eventRootId } from "@/shared/coHosts";
import { everyDateStatuses, type EveryDateAnswer, type EveryDateStatus, type RefusedDate } from "@/shared/everyDate";
import { fetchAll } from "@/shared/fetchAll";
import { asksWithGoing, countArgs, countRefusal, COUNTS_COLUMNS, type CountsRow } from "@/shared/headCounts";
import type { HeldStatuses } from "@/shared/householdReply";
import { spotsRefusal } from "@/shared/spots";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts } from "./backend";
import { supperFoodNote, type AnswerForm } from "./eventDetails";
import type { Event, Viewer } from "./types";

/** What List shows of the answers for every date. Events are named by their series. */
export type EveryDateRead = {
  /** The member's household's; null when they couldn't be read. */
  answers: readonly EveryDateAnswer[] | null;
  repeatingIds: readonly string[];
  /** The events that ask for anything on a Going answer, so Going to every date opens their page. */
  askingIds: readonly string[];
} & PartRead;

export const NO_EVERY_DATE_READ: EveryDateRead = { answers: [], repeatingIds: [], askingIds: [] };

/** What the member's household has saved for every date of one event. */
export type EveryDateSaved = {
  statuses: HeldStatuses;
  /** The sets the member can read: their household's, or their own. */
  counts: readonly CountsRow[];
  details: SavedDetails;
  prefill: string | null;
};

/** `refused` names the dates that kept the household's earlier others coming. */
export type EveryDateResult = { ok: true; refused: readonly RefusedDate[] } | { ok: false; message: string };

const ASKS_COLUMNS = "id, is_rsvp_enabled, recurrence_frequency, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, event_cancelled_at";
type AskingEvent = Pick<
  Event,
  | "id"
  | "is_rsvp_enabled"
  | "recurrence_frequency"
  | "ask_head_counts"
  | "allow_others"
  | "others_limit"
  | "ask_childcare"
  | "ask_food_needs"
  | "event_cancelled_at"
>;

const answersOf = (client: SupabaseClient, eventIds: string[]) =>
  fetchAll((from, to) =>
    client.rpc("my_household_every_date", { _event_ids: eventIds }).order("event_id").order("profile_id").range(from, to),
  );

/** What List needs for the repeating events among `dates`. Never fails the list: questions that couldn't be read count as asked. */
export async function readEveryDate(client: SupabaseClient, viewer: Viewer, dates: readonly Event[]): Promise<EveryDateRead> {
  const route = "/g/[groupId]/calendar";
  const asking = dates.filter((e) => e.is_rsvp_enabled && !e.event_cancelled_at);
  const roots = new Map<string, AskingEvent>(asking.filter((e) => !e.series_id).map((e) => [e.id, e]));
  // A date edited on its own carries neither its series' repeat nor what it asks.
  const missing = [...new Set(asking.map(eventRootId))].filter((id) => !roots.has(id));
  let seriesError: unknown = null;
  if (missing.length > 0) {
    const { data, error } = await client.from("events").select(ASKS_COLUMNS).eq("org_id", viewer.orgId).in("id", missing);
    if (error) logError("Event series read failed", error, { route, step: "events" });
    seriesError = error;
    for (const series of (data ?? []) as AskingEvent[]) roots.set(series.id, series);
  }
  const repeating = [...roots.values()].filter((e) => e.recurrence_frequency && e.is_rsvp_enabled && !e.event_cancelled_at);
  const unread = unreadParts([seriesError, "answers", "repeatingIds", "askingIds"]);
  if (repeating.length === 0) return { ...NO_EVERY_DATE_READ, ...unread };
  const ids = repeating.map((e) => e.id);
  const [answers, questions] = await Promise.all([
    answersOf(client, ids),
    fetchAll((from, to) =>
      client.from("event_questions").select("id, event_id").eq("org_id", viewer.orgId).in("event_id", ids).order("id").range(from, to),
    ),
  ]);
  if (answers.error) logError("Answers for every date read failed", answers.error, { route, step: "my_household_every_date" });
  if (questions.error) logError("Event questions read failed", questions.error, { route, step: "event_questions" });
  const asked = questions.error ? null : new Set(((questions.data ?? []) as { event_id: string }[]).map((q) => q.event_id));
  return {
    answers: answers.error ? null : ((answers.data ?? []) as EveryDateAnswer[]),
    repeatingIds: ids,
    askingIds: repeating.filter((e) => !asked || asked.has(e.id) || e.ask_food_needs || asksWithGoing(e)).map((e) => e.id),
    ...(seriesError ? unread : unreadParts([questions.error, "askingIds"])),
  };
}

/** Throws ReadError when any of it couldn't be read. */
export async function readEveryDateSaved(client: SupabaseClient, viewer: Viewer, event: Event): Promise<EveryDateSaved> {
  const eventId = eventRootId(event);
  const said = (table: string, columns: string) =>
    client.from(table).select(columns).eq("org_id", viewer.orgId).eq("event_id", eventId);
  // A host may read everyone's: only the member's own belong in their form.
  const own = (table: string, columns: string) => said(table, columns).eq("profile_id", viewer.userId);
  const [answers, notes, shortAnswers, food, choices, counts, others] = await Promise.all([
    answersOf(client, [eventId]),
    own("event_series_notes", "note"),
    own("event_series_short_answers", "question_id, answer"),
    own("event_series_food_needs", "food_needs"),
    own("event_series_choice_answers", "question_id, choice_id"),
    // The member's own household's only, for a host too.
    said("event_series_counts", COUNTS_COLUMNS),
    client
      .from("event_series_others_choices")
      .select("choice_id, people, event_series_counts!inner(event_id)")
      .eq("org_id", viewer.orgId)
      .eq("event_series_counts.event_id", eventId),
  ]);
  for (const [step, { error }] of Object.entries({ answers, notes, shortAnswers, food, choices, counts, others })) {
    if (error) throw new ReadError(logError("Answer for every date read failed", error, { route: "/g/[groupId]/calendar/[id]", step }), error);
  }
  const rows = <T>(read: { data: unknown }) => (read.data ?? []) as T[];
  const [foodNeeds] = rows<{ food_needs: string | null }>(food);
  return {
    statuses: everyDateStatuses(rows<EveryDateAnswer>(answers), eventId),
    counts: rows<CountsRow>(counts),
    details: {
      note: rows<{ note: string }>(notes)[0]?.note ?? "",
      shortAnswers: Object.fromEntries(rows<{ question_id: string; answer: string }>(shortAnswers).map((a) => [a.question_id, a.answer])),
      foodNeeds: foodNeeds ? (foodNeeds.food_needs ?? "") : null,
      choices: Object.fromEntries(rows<{ question_id: string; choice_id: string }>(choices).map((a) => [a.question_id, a.choice_id])),
      others: Object.fromEntries(rows<{ choice_id: string; people: number }>(others).map((o) => [o.choice_id, o.people])),
    },
    prefill: event.ask_food_needs && !foodNeeds ? await supperFoodNote(client, viewer) : null,
  };
}

/** One answer for every date still to come, for each of `profileIds`: all saved or none. Null clears it. */
export async function saveEveryDate(
  client: SupabaseClient,
  event: Event,
  profileIds: string[],
  status: EveryDateStatus | null,
  form?: AnswerForm,
): Promise<EveryDateResult> {
  const eventId = eventRootId(event);
  const { data, error } = await client.rpc("rsvp_set_every_date", {
    _event_id: eventId,
    _profile_ids: profileIds,
    ...(status ? { _status: status } : {}),
    ...(form ? { _saves_words: true, ...(form.counts ? countArgs(form.counts, event) : {}), ...form.details } : {}),
  });
  if (!error) return { ok: true, refused: (data ?? []) as RefusedDate[] };
  logError("Every-date reply failed", error, { route: "/g/[groupId]/calendar/[id]", ids: { event: eventId } });
  return {
    ok: false,
    message:
      (form && (detailsRefusal(error.code) ?? countRefusal(error.code, event))) ||
      spotsRefusal(error.code, error.details) ||
      "Couldn't save your reply. Try again.",
  };
}
