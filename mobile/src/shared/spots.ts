// Copied from lib/events/spots.ts in the web app; keep the two in step.
import { CANCELLED_ANSWER } from "./cancelled";
import type { CountsRow } from "./headCounts";
import type { ReplyKey } from "./replies";
import { dayKey, formatEventTime, formatInZone, isoToLocalInput, localToUTCISO } from "./zone";
import type { RsvpStatus } from "@/data/types";

export const SPOT_LIMIT_LABEL = "Limit spots";
export const SPOT_LIMIT_HELP = "Counts every attendee a Going answer brings. Leave empty for no limit.";
export const SPOT_LIMIT_ERROR = "Enter a number of 1 or more.";
export const REPLY_BY_LABEL = "Reply by";
export const REPLY_BY_HELP =
  "After this, members can't add people or answer Going or Maybe. They can still change to Can't go or lower their numbers.";
export const REPLY_BY_ERROR = "Pick a reply-by time before the event starts.";

export const FULL_HELP = "This date is full. Answer Going to join the waiting list.";
export const MOVED_IN = "You're going.";
export const HOST_ONLY_LINE = "Replies are closed. Going and Maybe are for you only.";
export const LOWER_ONLY_HELP = "Replies are closed. You can lower these numbers.";
export const LATE_ANSWER = "Replies are closed for this date. You can still change to Can't go.";
export const LATE_COUNTS = "Replies are closed. You can only lower this number.";
export const NO_NAME = "Someone in your household";
/** Under a date whose answer the person gave for every date. */
export const FROM_EVERY_DATE = "From your answer for every date";

/** What an event sets on its spots and its replies, on the series for any of its dates. */
export interface SpotSettings {
  /** Most attendees one date takes; null for no limit. */
  spot_limit: number | null;
  /** Null for none, and on a repeating event. */
  reply_by: string | null;
}

/** One date of an event with a limit, from `event_spots()`; a date it leaves out has nobody Going. */
export interface SpotsRow {
  event_id: string;
  occurrence_date: string;
  taken: number;
  /** Answers on the waiting list, not people. */
  waiting: number;
}

/** Where one person of the viewer's household stands on a date's waiting list, from `my_waiting_positions()`. */
export interface PositionRow {
  event_id: string;
  occurrence_date: string;
  profile_id: string;
  first_name: string | null;
  position: number;
  /** The Going came from an answer for every date. */
  from_series: boolean;
}

/** What a screen has read about the spots of the dates it shows. */
export interface SpotsRead {
  /** Null when they couldn't be read. */
  spots: readonly SpotsRow[] | null;
  positions: readonly PositionRow[];
  /** The events whose replies have closed that the viewer hosts, as far as it could be checked. */
  hostedIds: readonly string[];
}

export const NO_SPOTS_READ: SpotsRead = { spots: [], positions: [], hostedIds: [] };

/** What an answer to one date is shown beside, and what it may still be. */
export interface DateSpots {
  limited: boolean;
  /** Null with no limit, or when it couldn't be read. */
  left: number | null;
  /** "Friday, November 6 at 5:00 PM"; null when the event sets none. */
  replyBy: string | null;
  /** The reply-by date has passed. */
  closed: boolean;
  isHost: boolean;
  /** The viewer's household on this date's waiting list. */
  positions: readonly PositionRow[];
}

export const NO_DATE_SPOTS: DateSpots = {
  limited: false,
  left: null,
  replyBy: null,
  closed: false,
  isHost: false,
  positions: [],
};

export const repliesClosed = (settings: Pick<SpotSettings, "reply_by">, now: Date): boolean =>
  !!settings.reply_by && Date.parse(settings.reply_by) <= now.getTime();

export const replyByDate = (iso: string, zone: string): string =>
  `${formatInZone(iso, zone, { weekday: "long", month: "long", day: "numeric" })} at ${formatEventTime(iso, zone)}`;

export function dateSpots(
  settings: SpotSettings,
  key: Pick<ReplyKey, "eventId" | "date">,
  read: SpotsRead,
  { now, timeZone }: { now: Date; timeZone: string },
): DateSpots {
  const here = (row: { event_id: string; occurrence_date: string }) =>
    row.event_id === key.eventId && row.occurrence_date === key.date;
  const limited = settings.spot_limit != null;
  return {
    limited,
    left:
      settings.spot_limit == null || !read.spots
        ? null
        : Math.max(settings.spot_limit - (read.spots.find(here)?.taken ?? 0), 0),
    replyBy: !settings.reply_by ? null : replyByDate(settings.reply_by, timeZone),
    closed: repliesClosed(settings, now),
    isHost: read.hostedIds.includes(key.eventId),
    positions: read.positions.filter(here),
  };
}

/**
 * The days to ask `event_spots()` for, for the dates shown from `from` to `to`. A date moved into them
 * keeps its spots under the day it stood on, however far away that is.
 */
export function spotDays(
  events: readonly { start_time: string; series_occurrence_date: string | null }[],
  { from, to }: { from: string; to: string },
  timeZone: string,
): { from: string; to: string } {
  const days = [from, to];
  for (const { start_time, series_occurrence_date } of events) {
    if (!series_occurrence_date) continue;
    const shown = dayKey(start_time, timeZone);
    if (shown >= from && shown <= to) days.push(dayKey(series_occurrence_date, timeZone));
  }
  days.sort();
  return { from: days[0], to: days[days.length - 1] };
}

export const spotsLine = (left: number): string =>
  left === 0 ? "Full" : left === 1 ? "1 spot left" : `${left} spots left`;

/** The person's own line, or the one the rest of their household sees. */
export function positionLine(row: Pick<PositionRow, "first_name" | "position" | "from_series">, own: boolean): string {
  if (!own) return `${row.first_name?.trim() || NO_NAME} is number ${row.position} on the waiting list.`;
  return `${row.from_series ? `${FROM_EVERY_DATE}. ` : ""}You're number ${row.position} on the waiting list.`;
}

export const replyByLine = ({ replyBy, closed }: DateSpots): string | null =>
  replyBy === null
    ? null
    : closed
      ? `Replies closed on ${replyBy}. You can still change to Can't go or lower your numbers.`
      : `Reply by ${replyBy}`;

/** The lines under an answer to a date with a limit. */
export interface PlaceLines {
  /** On a full date, for someone who can still join its list. */
  help: string | null;
  /** The viewer's place on the list, that they have a spot, or that they answered for every date. */
  own: string | null;
  /** Each other person of their household on the list. */
  household: string[];
}

/** `own` is the viewer's answer as it was read: one just picked has no place yet. */
export function placeLines(
  spots: DateSpots,
  own: { status: RsvpStatus | null | undefined; isWaiting: boolean; fromSeries?: boolean },
  viewerId: string,
): PlaceLines {
  const mine = spots.positions.find((p) => p.profile_id === viewerId);
  const others = spots.positions.filter((p) => p.profile_id !== viewerId).sort((a, b) => a.position - b.position);
  const isGoing = own.status === "yes";
  const canJoin = !spots.closed || spots.isHost;
  const help = spots.left === 0 && !isGoing && canJoin ? FULL_HELP : null;
  const household = others.map((p) => positionLine(p, false));
  if (mine) return { help, own: positionLine(mine, true), household };
  const every = !!own.status && !!own.fromSeries;
  // One line for both, when the same answer left someone of the household waiting.
  if (every && isGoing && others[0]?.from_series) {
    return { help, own: null, household: [`${FROM_EVERY_DATE}. ${household[0]}`, ...household.slice(1)] };
  }
  return { help, own: every ? FROM_EVERY_DATE : spots.limited && isGoing && !own.isWaiting ? MOVED_IN : null, household };
}

export interface ReplyRules {
  /** The answers that can't be picked now. */
  off: readonly RsvpStatus[];
  /** Others coming and childcare can only go down. */
  lowerOnly: boolean;
  /** Going and Maybe are saved for the host alone, whoever else is chosen. */
  hostOnly: boolean;
}

/**
 * What an answer for `chosenIds` may be, as the database decides it. `shown` is
 * the answer they all hold: it stays on, to clear it or to save it again.
 */
export function replyRules(
  spots: Pick<DateSpots, "closed" | "isHost">,
  viewerId: string,
  chosenIds: readonly string[],
  shown: RsvpStatus | null,
): ReplyRules {
  if (!spots.closed) return { off: [], lowerOnly: false, hostOnly: false };
  if (spots.isHost && chosenIds.includes(viewerId)) {
    return { off: [], lowerOnly: false, hostOnly: chosenIds.length > 1 };
  }
  return { off: (["yes", "maybe"] as const).filter((status) => status !== shown), lowerOnly: true, hostOnly: false };
}

/** The line for a save the spots, the reply-by date or a cancel refused, or null for any other failure. */
export function spotsRefusal(code: string | undefined, detail: string | null | undefined): string | null {
  if (code === "EC001") return CANCELLED_ANSWER;
  if (code === "RC001") return LATE_ANSWER;
  if (code === "RC002") return LATE_COUNTS;
  if (code !== "SP001") return null;
  const left = Number(detail);
  if (!detail || !Number.isInteger(left)) return null;
  if (left <= 0) return "No spots are left.";
  return left === 1 ? "Only 1 spot is left." : `Only ${left} spots are left.`;
}

/** Both settings as typed: `replyBy` is a datetime-local value in the church's zone. */
export interface SpotDraft {
  limit: string;
  replyBy: string;
}

export const NO_SPOT_DRAFT: SpotDraft = { limit: "", replyBy: "" };

export const spotDraftOf = (settings: SpotSettings, timeZone: string): SpotDraft => ({
  limit: settings.spot_limit == null ? "" : String(settings.spot_limit),
  replyBy: !settings.reply_by ? "" : isoToLocalInput(settings.reply_by, timeZone),
});

interface SpotForm {
  /** The first start being saved, as an instant. */
  startAt: string;
  repeats: boolean;
  /** Ask for RSVPs is on, so the fields show. */
  asks: boolean;
  timeZone: string;
  stored: SpotSettings;
}

const parsedLimit = (typed: string): number | null | "wrong" => {
  const text = typed.trim();
  if (text === "") return null;
  return /^\d+$/.test(text) && Number(text) >= 1 ? Number(text) : "wrong";
};

/** Left alone, it keeps its stored instant: read back, an autumn hour that repeats is its first occurrence. */
const replyByOf = (draft: SpotDraft, { stored, timeZone }: SpotForm): string | null =>
  draft.replyBy === spotDraftOf(stored, timeZone).replyBy
    ? stored.reply_by
    : draft.replyBy
      ? localToUTCISO(draft.replyBy, timeZone)
      : null;

const isTooLate = (replyBy: string | null, form: SpotForm) =>
  replyBy !== null && Date.parse(replyBy) >= Date.parse(form.startAt);

export function spotErrors(draft: SpotDraft, form: SpotForm): { spot_limit?: string; reply_by?: string } {
  if (!form.asks) return {};
  return {
    ...(parsedLimit(draft.limit) === "wrong" ? { spot_limit: SPOT_LIMIT_ERROR } : {}),
    ...(!form.repeats && isTooLate(replyByOf(draft, form), form) ? { reply_by: REPLY_BY_ERROR } : {}),
  };
}

/**
 * The columns a save writes. With RSVPs off the fields are hidden, so what is
 * wrong in them can't be put right: a limit keeps its stored value, and a
 * reply-by the start has moved before is dropped, since the database refuses it.
 */
export function spotColumns(draft: SpotDraft, form: SpotForm): SpotSettings {
  const limit = parsedLimit(draft.limit);
  const replyBy = form.repeats ? null : replyByOf(draft, form);
  return {
    spot_limit: limit === "wrong" ? form.stored.spot_limit : limit,
    reply_by: isTooLate(replyBy, form) ? null : replyBy,
  };
}

type WaitingPerson = { id: string; family_id: string | null };

/** One line of the waiting list: the people of one answer who are named together. */
export interface WaitingEntry<P> {
  key: string;
  number: number;
  people: P[];
  /** What the household brings, on one line of its answers only. */
  counts: CountsRow | null;
}

export interface WaitingList<P> {
  /** Answers, not people or lines. */
  size: number;
  entries: WaitingEntry<P>[];
}

export const NO_WAITING_LIST: WaitingList<never> = { size: 0, entries: [] };

/**
 * A date's waiting list in order. `people` are those the viewer can name: an
 * answer with nobody to name has no line, and still counts and keeps its
 * number. Someone hidden comes with no household, so they stand on a line of
 * their own under their answer's number.
 */
export function waitingList<P extends WaitingPerson>(
  replies: ReadonlyMap<string, { waiting_order: number | null }>,
  people: readonly P[],
  sets: readonly CountsRow[] = [],
): WaitingList<P> {
  const orders = [...new Set([...replies.values()].flatMap((r) => (r.waiting_order == null ? [] : [r.waiting_order])))].sort(
    (a, b) => a - b,
  );
  const entries = orders.flatMap((order, i) => {
    const lines = new Map<string, P[]>();
    for (const person of people) {
      if (replies.get(person.id)?.waiting_order !== order) continue;
      const line = person.family_id ?? person.id;
      lines.set(line, [...(lines.get(line) ?? []), person]);
    }
    return [...lines]
      .sort(([, [a]], [, [b]]) => Number(a.family_id === null) - Number(b.family_id === null))
      .map(([key, held]) => ({
        key: `${order}-${key}`,
        number: i + 1,
        people: held,
        counts:
          sets.find(
            (set) =>
              set.waiting_order === order &&
              held.some((p) => (p.family_id ? set.family_id === p.family_id : set.profile_id === p.id)),
          ) ?? null,
      }));
  });
  return { size: orders.length, entries };
}

export const waitingHeading = (size: number): string => `Waiting list · ${size}`;
