import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { ASSIGN_CHANGE_COPY, ASSIGN_TAKEN_COPY } from "@/shared/assignCopy";
import { bookingMessage, type BookingOutcome } from "@/shared/bookingOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { formatMonthDay } from "@/shared/servingDates";

import { callWeb, type WebAnswer } from "./householdWrites";
import type { ServingAssignInput, ServingSignUpInput, ServingWriteResult } from "./servingBackend";

// Signing up, changing and cancelling go through the web app's route, which
// books the date and sends the confirmation and the "open again" emails.
const PATH = "/api/serving/signups";
// Filling a date for someone else has a route of its own, which emails the people it adds.
const ASSIGN_PATH = "/api/serving/assignments";
const ROUTE = "/g/[groupId]/group/serving/[teamId]";

const TAKEN_COPY = { 409: "Someone just signed up for that date. Thank you anyway." };

type Verb = "POST" | "PATCH" | "DELETE";

const isRecord = (body: unknown): body is Record<string, unknown> => !!body && typeof body === "object";

function isBookingOutcome(body: unknown): body is BookingOutcome {
  if (!isRecord(body) || !Array.isArray(body.booked) || body.booked.length === 0) return false;
  return body.booked.every((b) => isRecord(b) && typeof b.date === "string");
}

/**
 * Sends one request and answers with the web's words. `accepted` proves the
 * 200 is the route's own answer: a request the web app does not take as signed
 * in can come back as a 200 page.
 */
async function send(
  client: SupabaseClient,
  method: Verb,
  body: object,
  action: string,
  accepted: (body: unknown) => string | null,
  known?: Partial<Record<number, string>>,
  path = PATH,
): Promise<ServingWriteResult> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, path, { method, body: JSON.stringify(body) });
  } catch (error) {
    logError("Serving request failed", error, { route: ROUTE, step: method });
    return { ok: false, message: failureMessage(action, "network") };
  }
  if (answer === "signedOut") return { ok: false, message: failureMessage(action, 401) };
  if (answer.status === 200) {
    const message = accepted(answer.body);
    if (message !== null) return { ok: true, message };
    logError("Serving request answered with another page", { status: 200 }, { route: ROUTE, step: method });
    return { ok: false, message: failureMessage(action) };
  }
  return { ok: false, message: failureMessage(action, answer.status, known) };
}

/** Takes a date, and the following dates asked for; the route stops at the first one it cannot book. */
export function servingSignUp(client: SupabaseClient, input: ServingSignUpInput): Promise<ServingWriteResult> {
  return send(
    client,
    "POST",
    // The route's `groupId` is the team's id.
    { groupId: input.teamId, serviceDate: input.date, attendeeProfileIds: input.attendeeIds, extraDates: input.extraDates },
    "sign you up",
    (body) => (isBookingOutcome(body) ? bookingMessage(body, (date) => formatMonthDay(date, input.today)) : null),
    TAKEN_COPY,
  );
}

/** Switches a date between the couple, one of them, or the other. */
export function servingChange(client: SupabaseClient, signupId: string, attendeeIds: string[]): Promise<ServingWriteResult> {
  return send(
    client,
    "PATCH",
    { signupId, attendeeProfileIds: attendeeIds },
    "change who's serving",
    (body) => (isRecord(body) && typeof body.added === "number" ? "Saved." : null),
  );
}

/** What a cancel says once it lands: the viewer alone left a date other people stay on, or the date opened up. */
export function cancelledMessage(stays: unknown): string {
  return Array.isArray(stays) && stays.length > 0 ? "You're off this date." : "Serving cancelled.";
}

/**
 * Cancels the date for the member and their spouse, and the route tells the
 * team's leads it opened back up. When someone else is on the date the route
 * takes only the member off it and answers with who stays.
 */
export function servingCancel(client: SupabaseClient, signupId: string): Promise<ServingWriteResult> {
  return send(
    client,
    "DELETE",
    { signupId },
    "cancel this serving",
    (body) => (isRecord(body) && body.success === true ? cancelledMessage(body.stays) : null),
    { 409: "This date just changed. Pull down to refresh, then try again." },
  );
}

/** Fills a date for someone on the team, or a couple on it, or changes who is on a date a leader filled. */
export function servingAssign(client: SupabaseClient, input: ServingAssignInput, profileIds: string[]): Promise<ServingWriteResult> {
  if (input.signupId) {
    return send(
      client,
      "PATCH",
      { signupId: input.signupId, profileIds },
      "change who's serving",
      (body) => (isRecord(body) && typeof body.added === "number" ? "" : null),
      ASSIGN_CHANGE_COPY,
      ASSIGN_PATH,
    );
  }
  return send(
    client,
    "POST",
    { teamId: input.teamId, serviceDate: input.date, profileIds },
    "add them to the date",
    (body) => (isRecord(body) && isRecord(body.signup) && typeof body.signup.id === "string" ? "" : null),
    ASSIGN_TAKEN_COPY,
    ASSIGN_PATH,
  );
}
