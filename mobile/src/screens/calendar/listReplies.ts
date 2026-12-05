import type { Event, RsvpStatus } from "@/data/types";
import { replyFor, replyKey, replyOpen, type ReplyKey, type ReplyRow } from "@/shared/replies";

/** One name per date a reply can answer, for holding a reply while it saves. */
export const replyKeyName = (key: ReplyKey) => `${key.eventId}|${key.date}`;

/**
 * What a List row's reply control shows: the date's key and the member's
 * answer, a save still under way first. Null when the event takes no replies
 * or the date has ended, as on the event's page.
 */
export function listReply(
  event: Event,
  rows: readonly ReplyRow[],
  saving: ReadonlyMap<string, RsvpStatus | null>,
  userId: string,
  zone: string,
  now: Date,
): { key: ReplyKey; status: RsvpStatus | null } | null {
  if (!event.is_rsvp_enabled || !replyOpen(now, event.start_time, event.end_time)) return null;
  const key = replyKey(event, zone);
  const name = replyKeyName(key);
  if (saving.has(name)) return { key, status: saving.get(name) ?? null };
  return { key, status: replyFor(rows, key, userId)?.status ?? null };
}

/** Tapping the current answer again clears it, as on the event's page. */
export function nextStatus(current: RsvpStatus | null, picked: RsvpStatus): RsvpStatus | null {
  return current === picked ? null : picked;
}

/** The member's rows after a saved reply: the date's own row replaced by the new answer, or dropped when it was cleared. */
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
  return status ? [...kept, { event_id: key.eventId, user_id: userId, status, occurrence_date: key.date }] : kept;
}
