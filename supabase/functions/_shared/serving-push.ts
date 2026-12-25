// The words of a serving push: the reminder, and the open dates sent on the
// 1st or by a person from the team's page. Pure, so the hourly job, the
// monthly job and the web route build the same text.

import type { PushNotice } from "./expo-push.ts";
import { formatServiceDateWithYear } from "./serving-dates.ts";

/** How much of a note a push carries. */
export const NOTE_START_MAX = 150;

/** The start of a note for a push: line breaks as spaces, cut on a whole character, "…" when cut. */
export function noteStart(note: string): string {
  const chars = [...note.replace(/\s+/g, " ").trim()];
  if (chars.length <= NOTE_START_MAX) return chars.join("");
  return `${chars.slice(0, NOTE_START_MAX - 1).join("").trimEnd()}…`;
}

export function servingReminderPushBody(serviceDate: string): string {
  return `You're serving on ${formatServiceDateWithYear(serviceDate)}.`;
}

/**
 * The open dates, earliest first. `sender` is the person who sent them; with
 * none, or with no name saved, the words are the monthly ones.
 */
export function openDatesPushBody(openDates: readonly string[], sender?: string | null, note?: string | null): string {
  const dates = [...openDates].sort();
  const next = formatServiceDateWithYear(dates[0]);
  const from = sender?.trim();
  const body = from
    ? dates.length === 1
      ? `${from} is looking for someone to serve on ${next}.`
      : `${from} is looking for someone to serve. ${dates.length} open dates, next ${next}.`
    : dates.length === 1
    ? `${next} still needs someone.`
    : `${dates.length} dates still need someone. The next is ${next}.`;
  const start = note ? noteStart(note) : "";
  return start ? `${body} “${start}”` : body;
}

/** A push that opens the team's Serving page. */
export function servingPushNotice(
  to: { profileId: string; groupId: string; teamId: string; teamName: string },
  body: string,
): PushNotice {
  return {
    profileId: to.profileId,
    title: to.teamName,
    body,
    data: { kind: "serving", groupId: to.groupId, teamId: to.teamId },
  };
}
