import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import {
  detailsRefusal,
  type AnswerAsks,
  type DetailsArgs,
  type HostDetails,
  type SavedDetails,
} from "@/shared/answerDetails";
import { fetchAll } from "@/shared/fetchAll";
import { countArgs, countRefusal, type AnswerCounts } from "@/shared/headCounts";
import { QUESTION_COLUMNS, questionsFrom, type QuestionRow } from "@/shared/questions";
import { replyKey, type ReplyKey } from "@/shared/replies";
import { spotsRefusal } from "@/shared/spots";

import { ReadError, type WriteResult } from "./backend";
import type { Event, RsvpStatus, Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/[id]";

/** An answer with everything its form holds. `counts` is left out where the form doesn't ask for them. */
export type AnswerForm = { counts?: AnswerCounts; details: DetailsArgs };

export type AnswerDetailsRead = {
  asks: AnswerAsks;
  own: SavedDetails;
  prefill: string | null;
  host: HostDetails | null;
};

function failed(error: unknown, step: string): never {
  throw new ReadError(logError("Event answer details read failed", error, { route: ROUTE, step }), error);
}

/**
 * The member's own latest Supper club food note. A supper's host, or whoever manages Supper club,
 * reads other parties' notes too, so this asks for their own parties only. A failed read leaves the
 * field empty.
 */
export async function supperFoodNote(client: SupabaseClient, viewer: Viewer): Promise<string | null> {
  const { data: parties, error: partiesError } = await client.rpc("supper_my_party_ids");
  if (partiesError) logError("Supper club parties read failed", partiesError, { route: ROUTE, step: "supper_my_party_ids" });
  if (!parties?.length) return null;
  const { data, error } = await client
    .from("supper_party_notes")
    .select("food_notes")
    .eq("org_id", viewer.orgId)
    .in("party_id", parties as string[])
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) logError("Supper club food note read failed", error, { route: ROUTE, step: "supper_party_notes" });
  return (data as { food_notes: string }[] | null)?.[0]?.food_notes ?? null;
}

/** What the event asks, what the member said for the date, and for a host what everyone did. */
export async function readAnswerDetails(
  client: SupabaseClient,
  viewer: Viewer,
  event: Event,
  key: ReplyKey,
  { isHost, open }: { isHost: boolean; open: boolean },
): Promise<AnswerDetailsRead | null> {
  // What was said matters only to someone who can answer, and to a host.
  if (!isHost && !open) return null;
  const date = { _event_id: key.eventId, _occurrence_date: key.date };
  const none = { data: [], error: null };
  /** One date's rows: row security returns the member's own, or every row to a host. */
  const said = (table: string, columns: string) =>
    fetchAll((from, to) =>
      client
        .from(table)
        .select(columns)
        .eq("org_id", viewer.orgId)
        .eq("event_id", key.eventId)
        .eq("occurrence_date", key.date)
        .order("id")
        .range(from, to),
    );
  const [questions, notes, shortAnswers, choices, food, ownOthers, totals, foodList, others] = await Promise.all([
    client.from("event_questions").select(QUESTION_COLUMNS).eq("org_id", viewer.orgId).eq("event_id", key.eventId),
    said("event_answer_notes", "profile_id, note"),
    said("event_short_answers", "profile_id, question_id, answer"),
    said("event_choice_answers", "profile_id, question_id, choice_id"),
    said("event_answer_food_needs", "profile_id, food_needs"),
    // The member's own household's only, for a host too.
    event.ask_head_counts
      ? client
          .from("event_others_choices")
          .select("choice_id, people, event_answer_counts!inner(event_id, occurrence_date)")
          .eq("org_id", viewer.orgId)
          .eq("event_answer_counts.event_id", key.eventId)
          .eq("event_answer_counts.occurrence_date", key.date)
      : none,
    isHost ? client.rpc("event_choice_totals", date) : none,
    isHost && event.ask_food_needs
      ? fetchAll((from, to) => client.rpc("event_food_needs", date).order("profile_id").range(from, to))
      : none,
    isHost && event.ask_head_counts
      ? fetchAll((from, to) =>
          client.rpc("event_attendee_choices", date).order("family_id").order("profile_id").order("choice_id").range(from, to),
        )
      : none,
  ]);
  if (questions.error) failed(questions.error, "event_questions");
  if (notes.error) failed(notes.error, "event_answer_notes");
  if (shortAnswers.error) failed(shortAnswers.error, "event_short_answers");
  if (choices.error) failed(choices.error, "event_choice_answers");
  if (food.error) failed(food.error, "event_answer_food_needs");
  if (ownOthers.error) failed(ownOthers.error, "event_others_choices");
  if (totals.error) failed(totals.error, "event_choice_totals");
  if (foodList.error) failed(foodList.error, "event_food_needs");
  if (others.error) failed(others.error, "event_attendee_choices");

  const rows = <T>(read: { data: unknown }) => (read.data ?? []) as T[];
  // Never another person's rows, which a host reads too: the form shows only what the member said themselves.
  const own = <T extends { profile_id: string }>(read: { data: unknown }) =>
    rows<T>(read).filter((row) => row.profile_id === viewer.userId);
  const [foodNeeds] = own<{ profile_id: string; food_needs: string | null }>(food);
  const everyone: HostDetails | null = isHost
    ? {
        notes: rows(notes),
        shortAnswers: rows(shortAnswers),
        choices: rows(choices),
        foodNeeds: rows(foodList),
        totals: rows(totals),
        others: rows(others),
      }
    : null;
  return {
    asks: { questions: questionsFrom(rows<QuestionRow>(questions)), foodNeeds: event.ask_food_needs },
    own: {
      note: own<HostDetails["notes"][number]>(notes)[0]?.note ?? "",
      shortAnswers: Object.fromEntries(own<HostDetails["shortAnswers"][number]>(shortAnswers).map((a) => [a.question_id, a.answer])),
      foodNeeds: foodNeeds ? (foodNeeds.food_needs ?? "") : null,
      choices: Object.fromEntries(own<HostDetails["choices"][number]>(choices).map((a) => [a.question_id, a.choice_id])),
      others: Object.fromEntries(rows<{ choice_id: string; people: number }>(ownOthers).map((o) => [o.choice_id, o.people])),
    },
    prefill: open && event.ask_food_needs && !foodNeeds ? await supperFoodNote(client, viewer) : null,
    host: everyone,
  };
}

/** One answer and everything said with it, for each of `profileIds`: all saved or none. */
export async function saveAnswer(
  client: SupabaseClient,
  viewer: Viewer,
  event: Event,
  profileIds: string[],
  status: RsvpStatus,
  { counts, details }: AnswerForm,
): Promise<WriteResult> {
  const key = replyKey(event, viewer.timeZone);
  const { error } = await client.rpc("rsvp_answer_set", {
    _event_id: key.eventId,
    _occurrence_date: key.date,
    _profile_ids: profileIds,
    _status: status,
    ...(status === "yes" && counts ? countArgs(counts, event) : {}),
    ...details,
  });
  if (!error) return { ok: true };
  logError("Event answer failed", error, { route: ROUTE, ids: { event: key.eventId } });
  return {
    ok: false,
    message: detailsRefusal(error.code) ??
      countRefusal(error.code, event) ??
      spotsRefusal(error.code, error.details) ??
      "Couldn't save your reply. Try again.",
  };
}

/** The events of these groups whose quick Going opens their page, a moved date by its series; null when they couldn't be read. */
export async function readFormEventIds(client: SupabaseClient, groupIds: string[]): Promise<string[] | null> {
  const { data, error } = await client.rpc("event_ids_opening_form", { _group_ids: groupIds });
  if (!error) return (data ?? []) as string[];
  logError("Events that open their answer form read failed", error, { route: "/g/[groupId]/calendar", step: "event_ids_opening_form" });
  return null;
}
