import type { AttendeePerson } from "@/lib/events/attendees";
import type { HeldStatuses } from "@/lib/events/householdReply";
import { everyDateRow, repliesForDate, type ReplyKey, type ReplyRow } from "@/lib/events/replies";

// The two rules of a host's lists that the event's page and the attendee list
// both follow, so one can't show someone the other leaves out.

/**
 * Everyone's answer to one date. The nightly fill gives a date its rows, so on a date it has not
 * reached the viewer's own household counts by its answer for every date. `everyStatuses` is left
 * out where that answer says nothing of the date: with a spot limit, only a row holds a spot.
 */
export function answersForDate(
  forDate: ReadonlyMap<string, ReplyRow>,
  key: ReplyKey,
  householdIds: readonly string[],
  everyStatuses: HeldStatuses | undefined,
): Map<string, ReplyRow> {
  return repliesForDate(
    [
      ...forDate.values(),
      ...householdIds.flatMap((personId) => {
        const status = everyStatuses?.[personId];
        return status ? [everyDateRow(key.eventId, personId, status)] : [];
      }),
    ],
    key,
  );
}

/** People outside the group as their profiles name them; someone hidden comes with no household. */
export const namedOutsideGroup = (rows: readonly (AttendeePerson & { is_unlisted: boolean })[]): AttendeePerson[] =>
  rows.map(({ is_unlisted, ...person }) => ({ ...person, family_id: is_unlisted ? null : person.family_id }));
