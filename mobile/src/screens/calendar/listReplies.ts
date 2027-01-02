import type { Event, RsvpStatus } from "@/data/types";
import type { ListSpots } from "@/data/eventSpots";
import type { EveryDateRead } from "@/data/everyDate";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { everyDateStatuses } from "@/shared/everyDate";
import type { HeldStatuses, HouseholdPerson } from "@/shared/householdReply";
import { everyDateRow, isWaiting, replyFor, replyKey, replyOpen, type ReplyKey, type ReplyRow } from "@/shared/replies";
import { dateSpots, NO_DATE_SPOTS, NO_NAME, placeLines, replyRules, type DateSpots, type PlaceLines } from "@/shared/spots";

/** One name per date a reply can answer, for holding a reply while it saves. */
export const replyKeyName = (key: ReplyKey) => `${key.eventId}|${key.date}`;
/** The same for an event's answer for every date. */
export const everyDateName = (eventId: string) => `${eventId}|every`;
export const isEveryDateName = (name: string) => name.endsWith("|every");

/** What a List row's reply control shows. */
export type RowReply = {
  key: ReplyKey;
  /** The member's answer, a save still under way first. */
  status: RsvpStatus | null;
  spots: DateSpots;
  /** Under the answer, as it was last read. */
  place: PlaceLines;
  /** The answer came from the member's answer for every date. */
  fromSeries: boolean;
  /** The household's answers for every date; null on an event with one date, and where they couldn't be read. */
  everyDate: { statuses: HeldStatuses; people: readonly HouseholdPerson[]; asks: boolean } | null;
  /** The answers that can't be picked now. */
  off: readonly RsvpStatus[];
};

/**
 * One date's reply, or null when the event takes no replies or the date is
 * cancelled or has ended, as on the event's page.
 */
export function listReply(
  event: Event,
  rows: readonly ReplyRow[],
  saving: ReadonlyMap<string, RsvpStatus | null>,
  userId: string,
  zone: string,
  now: Date,
  listSpots: ListSpots,
  everyDateRead: EveryDateRead,
): RowReply | null {
  if (isCancelledOccurrence(event) || !event.is_rsvp_enabled || !replyOpen(now, event.start_time, event.end_time)) return null;
  const key = replyKey(event, zone);
  const name = replyKeyName(key);
  const settings = listSpots.settings[key.eventId];
  const everyDate = everyDateOf(everyDateRead, key.eventId, userId);
  const everyOwn = everyDate?.statuses[userId];
  // With a limit, only the date's own row says whether they have a spot.
  const own = replyFor(everyOwn && settings?.spot_limit == null ? [...rows, everyDateRow(key.eventId, userId, everyOwn)] : rows, key, userId);
  const held = own?.status ?? null;
  const fromSeries = own?.from_series ?? false;
  const spots = settings ? dateSpots(settings, key, listSpots.read, { now, timeZone: zone }) : NO_DATE_SPOTS;
  return {
    key,
    status: saving.has(name) ? (saving.get(name) ?? null) : held,
    spots,
    place: placeLines(spots, { status: held, isWaiting: isWaiting(own), fromSeries }, userId),
    fromSeries,
    everyDate,
    off: replyRules(spots, userId, [userId], held).off,
  };
}

function everyDateOf(read: EveryDateRead, eventId: string, userId: string): RowReply["everyDate"] {
  if (!read.answers || !read.repeatingIds.includes(eventId)) return null;
  const answers = read.answers.filter((a) => a.event_id === eventId);
  const named = (id: string, first_name: string | null) => ({ id, first_name, last_name: null, preferred_name: null, suffix: null });
  return {
    statuses: everyDateStatuses(answers, eventId),
    // The member is named "You", so they need no name of their own.
    people: [named(userId, null), ...answers.filter((a) => a.profile_id !== userId).map((a) => named(a.profile_id, a.first_name?.trim() || NO_NAME))],
    asks: read.askingIds.includes(eventId),
  };
}

/** `read` with no answers at all when it names them as unread, so keepNamedParts can't bring back ones that have changed since. */
export function withoutUnreadAnswers(read: EveryDateRead): EveryDateRead {
  if (!read.unreadParts?.includes("answers")) return read;
  return { ...read, answers: null, unreadParts: read.unreadParts.filter((part) => part !== "answers") };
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
  return status ? [...kept, { event_id: key.eventId, user_id: userId, status, occurrence_date: key.date, waiting_order: null, from_series: false }] : kept;
}
