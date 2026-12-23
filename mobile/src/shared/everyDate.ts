// Copied from lib/events/everyDate.ts in the web app; keep the two in step.
import { detailsArgs, type AnswerAsks, type DetailsDraft } from "./answerDetails";
import { countArgs, type AnswerCounts, type HeadCountSettings } from "./headCounts";
import { householdSummary, type HeldStatuses, type HouseholdPerson } from "./householdReply";
import type { RsvpStatus } from "@/data/types";

/** What a person can answer for every date of a repeating event. */
export type EveryDateStatus = Exclude<RsvpStatus, "maybe">;

export const EVERY_DATE_LABEL = "Every date";
export const EVERY_DATE_LABELS: Record<EveryDateStatus, string> = {
  yes: "Going to every date",
  no: "Can't go to every date",
};
export const EVERY_DATE_SELECTED = "Selected. Select again to clear.";
export const EVERY_DATE_HELP = "Your note, answers and counts apply to every date. You can change one date later.";
export const SAVE_EVERY_DATE = "Save for every date";

/** One person of the viewer's household with an answer for every date, from `my_household_every_date()`. */
export interface EveryDateAnswer {
  event_id: string;
  profile_id: string;
  first_name: string | null;
  status: string;
}

export const everyDateStatuses = (answers: readonly EveryDateAnswer[], eventId: string): HeldStatuses =>
  Object.fromEntries(
    answers.filter((a) => a.event_id === eventId).map((a) => [a.profile_id, a.status === "no" ? "no" : "yes"]),
  );

/** "Going to every date: You and Chloe", one line for each answer someone in the household holds. */
export const everyDateSummary = (
  statuses: HeldStatuses,
  viewerId: string,
  people: readonly HouseholdPerson[],
): string[] =>
  householdSummary(statuses, viewerId, people).flatMap(({ status, names }) =>
    status === "maybe" ? [] : [`${EVERY_DATE_LABELS[status]}: ${names}`],
  );

/** A date where the household has spots and its others coming didn't fit, from `rsvp_set_every_date()`. */
export interface RefusedDate {
  occurrence_date: string;
  starts_at: string;
  spots_left: number;
}

/** `date` is the date as the event's page heads it. */
export function refusedDateLine(left: number, date: string): string {
  const spots = left <= 0 ? "No spots are left" : left === 1 ? "Only 1 spot is left" : `Only ${left} spots are left`;
  return `${spots} on ${date}. That date keeps your earlier others coming.`;
}

/** The form as `rsvp_set_every_date()` takes it, beside the event and the people. */
export function everyDateArgs(
  form: { counts: AnswerCounts; details: DetailsDraft; othersComing: number | null },
  settings: HeadCountSettings,
  asks: AnswerAsks,
  chosenIds: readonly string[],
) {
  return {
    _saves_words: true,
    ...countArgs(form.counts, settings),
    ...detailsArgs(form.details, asks, chosenIds, form.othersComing),
  };
}
