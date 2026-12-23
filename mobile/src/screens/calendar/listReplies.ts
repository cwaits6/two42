import type { Event, RsvpStatus } from "@/data/types";
import type { ListSpots } from "@/data/eventSpots";
import { isWaiting, replyFor, replyKey, replyOpen, type ReplyKey, type ReplyRow } from "@/shared/replies";
import { dateSpots, NO_DATE_SPOTS, placeLines, replyRules, type DateSpots, type PlaceLines } from "@/shared/spots";

/** One name per date a reply can answer, for holding a reply while it saves. */
export const replyKeyName = (key: ReplyKey) => `${key.eventId}|${key.date}`;

/** What a List row's reply control shows. */
export type RowReply = {
  key: ReplyKey;
  /** The member's answer, a save still under way first. */
  status: RsvpStatus | null;
  spots: DateSpots;
  /** Under the answer, as it was last read. */
  place: PlaceLines;
  /** The answers that can't be picked now. */
  off: readonly RsvpStatus[];
};

/**
 * One date's reply, or null when the event takes no replies or the date has
 * ended, as on the event's page.
 */
export function listReply(
  event: Event,
  rows: readonly ReplyRow[],
  saving: ReadonlyMap<string, RsvpStatus | null>,
  userId: string,
  zone: string,
  now: Date,
  listSpots: ListSpots,
): RowReply | null {
  if (!event.is_rsvp_enabled || !replyOpen(now, event.start_time, event.end_time)) return null;
  const key = replyKey(event, zone);
  const name = replyKeyName(key);
  const own = replyFor(rows, key, userId);
  const held = own?.status ?? null;
  const settings = listSpots.settings[key.eventId];
  const spots = settings ? dateSpots(settings, key, listSpots.read, { now, timeZone: zone }) : NO_DATE_SPOTS;
  return {
    key,
    status: saving.has(name) ? (saving.get(name) ?? null) : held,
    spots,
    place: placeLines(spots, { status: held, isWaiting: isWaiting(own) }, userId),
    off: replyRules(spots, userId, [userId], held).off,
  };
}

/** Tapping the current answer again clears it, as on the event's page. */
export function nextStatus(current: RsvpStatus | null, picked: RsvpStatus): RsvpStatus | null {
  return current === picked ? null : picked;
}

/** The member's rows after a reply saved to a date with no limit: the date's own row replaced by the new answer, or dropped when it was cleared. */
export function withReply(
  rows: readonly ReplyRow[],
  key: ReplyKey,
  userId: string,
  status: RsvpStatus | null,
): ReplyRow[] {
  const kept = rows.filter(
    (row) =>
      row.user_id !== userId ||
      !(
        (row.event_id === key.eventId && row.occurrence_date === key.date) ||
        (key.editedId !== null && row.event_id === key.editedId)
      ),
  );
  return status ? [...kept, { event_id: key.eventId, user_id: userId, status, occurrence_date: key.date, waiting_order: null }] : kept;
}
