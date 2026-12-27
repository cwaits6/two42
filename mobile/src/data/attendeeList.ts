import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";

import { memberHeaders } from "./memberHeaders";

const ROUTE = "/g/[groupId]/calendar/[id]";
// A list of hundreds of people is read in parts on the server, so it takes longer than most answers.
const TIMEOUT_MS = 60_000;
const BYTE_ORDER_MARK = "\uFEFF";

export const ATTENDEE_LIST_ACTION = "make the attendee list";

/** `message` is shown as is. */
export type AttendeeListFile = { ok: true; fileName: string; csv: string } | { ok: false; message: string };

/** Hosts only: one date's attendee list as a CSV file, made by the server from the answers as they are now. */
export type AttendeeListBackend = {
  /** `eventId` is the event the page shows, and `date` the day its answers are saved under. */
  attendeeList(groupId: string, eventId: string, date: string): Promise<AttendeeListFile>;
};

const failed = (failure: number | "network"): AttendeeListFile => ({
  ok: false,
  message: failureMessage(ATTENDEE_LIST_ACTION, failure),
});

/** The route's file name, kept to letters, digits and dashes, or one with the date alone. */
function fileNameOf(disposition: string | null, date: string): string {
  const named = /filename="([^"]+)\.csv"/.exec(disposition ?? "")?.[1]?.replace(/[^A-Za-z0-9-]/g, "");
  return `${named || `attendee-list-${date}`}.csv`;
}

/** The web app's own file, so both apps give a host the same one. */
export async function attendeeList(client: SupabaseClient, groupId: string, eventId: string, date: string): Promise<AttendeeListFile> {
  let response: Response;
  let body: string;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) return failed(401);
    const path = `/api/groups/${encodeURIComponent(groupId)}/events/${encodeURIComponent(eventId)}/attendee-list`;
    response = await fetch(webUrl(`${path}?date=${encodeURIComponent(date)}`), {
      signal: controller.signal,
      headers: memberHeaders(token),
    });
    body = await response.text();
  } catch {
    return failed("network");
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 200 && response.headers.get("Content-Type")?.startsWith("text/csv")) {
    return {
      ok: true,
      fileName: fileNameOf(response.headers.get("Content-Disposition"), date),
      // Reading the answer as text drops the mark, and Excel needs it to read accents.
      csv: body.startsWith(BYTE_ORDER_MARK) ? body : BYTE_ORDER_MARK + body,
    };
  }
  // Only the status: the body of a success is everyone's names and answers.
  logWarn("Attendee list refused", undefined, { route: ROUTE, step: "attendee_list", ids: { status: response.status } });
  // A 200 that isn't the file is the sign-in page.
  return failed(response.status === 200 ? 401 : response.status);
}

export const createSupabaseAttendeeList = (client: SupabaseClient): AttendeeListBackend => ({
  attendeeList: (groupId, eventId, date) => attendeeList(client, groupId, eventId, date),
});
