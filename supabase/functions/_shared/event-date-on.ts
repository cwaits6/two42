// The check just before a reminder for an event's date goes out: a host can
// cancel the date after the job read it. A cancel in the moment between this
// answer and the email or push service taking the message is not caught: that
// would mean holding the event locked while the service answers.

import { logError } from "./log.ts";

type QueryError = { message: string } | null;

export interface EventDateOnClient {
  rpc(
    fn: "event_date_is_on",
    args: { _org_id: string; _event_id: string; _occurrence_date: string },
  ): PromiseLike<{ data: boolean | null; error: QueryError }>;
}

/**
 * Whether the date is neither cancelled nor deleted. `eventId` is the event's
 * own row, never the row of one date. Throws when the check itself fails, so a
 * caller cannot take that for a date that is on.
 */
export async function eventDateIsOn(
  supabase: EventDateOnClient,
  orgId: string,
  eventId: string,
  occurrenceDate: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("event_date_is_on", {
    _org_id: orgId,
    _event_id: eventId,
    _occurrence_date: occurrenceDate,
  });
  if (error) logError("event_date_is_on failed", error, { ids: { org: orgId, event: eventId } });
  if (error) throw new Error(`event_date_is_on failed: ${error.message}`);
  return data === true;
}
