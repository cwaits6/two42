// Copied from lib/events/copyEvent.ts in the web app; keep the two in step.
import { DateTime } from "luxon";
import type { CoHost, EventHosts } from "./coHosts";
import type { ContactPerson } from "./gettingThere";
import { DEFAULT_EVENT_DURATION_MS } from "./meetings";
import { expandOccurrences } from "./recurrence";
import { dayKey, isoToLocalInput } from "./zone";
import type { Event } from "@/data/types";

// "Make a copy": the rules for a new event that starts from another one.

export const MAKE_A_COPY = "Make a copy";
export const NO_DATE = "No date";
export const CHOOSE_DATE = "Choose a date.";
export const COPIED_ITEMS_LINE = "You can change this list on the event's page after you save.";
export const NOT_ALL_COPIED = "Event added, but not everything was copied. Check the event's page.";
export const neededLabel = (needed: number): string => `${needed} needed`;

/**
 * The start and end of a copy while its form is open, on the church's clock. The start keeps its time of day
 * apart from its date, which is empty until the host chooses it.
 */
export interface CopyTimes {
  /** "YYYY-MM-DD", or "". */
  date: string;
  /** "HH:mm", or "". */
  clock: string;
  /** From the start to the end by the clock on the wall; null for no end. */
  minutes: number | null;
  /** The days a multi-day event runs from its first to its last; 0 for one shorter than a day, overnight or not. */
  days: number;
  /** The end once the host has set one that no longer follows the start. */
  end: ClockTime | null;
}

export interface ClockTime {
  date: string;
  clock: string;
}

const NO_TIME: ClockTime = { date: "", clock: "" };
const DAY_MINUTES = 24 * 60;
// Counted in UTC, which no clock change shortens.
const ANY_DAY = "2001-01-01";
const at = ({ date, clock }: ClockTime) => DateTime.fromISO(`${date}T${clock}`, { zone: "utc" });
const minutesBetween = (from: ClockTime, to: ClockTime) => at(to).diff(at(from), "minutes").minutes;
const daysSpanned = (clock: string, minutes: number): number =>
  minutes < DAY_MINUTES ? 0 : Math.floor((minutesBetween({ date: ANY_DAY, clock: "00:00" }, { date: ANY_DAY, clock }) + minutes) / DAY_MINUTES);
const split = (local: string): ClockTime => ({ date: local.slice(0, 10), clock: local.slice(11, 16) });
const joined = ({ date, clock }: ClockTime) => (date && clock ? `${date}T${clock}` : "");

export function copyTimes(event: Pick<Event, "start_time" | "end_time">, timeZone: string): CopyTimes {
  const start = split(isoToLocalInput(event.start_time, timeZone));
  const length = event.end_time ? Math.round((Date.parse(event.end_time) - Date.parse(event.start_time)) / 60_000) : 0;
  const onTheWall = event.end_time ? minutesBetween(start, split(isoToLocalInput(event.end_time, timeZone))) : 0;
  // An end in an hour the clocks repeat can read as before its start.
  const minutes = onTheWall > 0 ? onTheWall : length;
  return { date: "", clock: start.clock, minutes: minutes > 0 ? minutes : null, days: daysSpanned(start.clock, minutes), end: null };
}

/** The end as the form shows it. Its date is empty until the start has one. */
export function copyEnd(times: CopyTimes): ClockTime {
  if (times.end) return times.end;
  if (times.minutes === null || !times.clock) return NO_TIME;
  const end = at({ date: times.date || ANY_DAY, clock: times.clock }).plus({ minutes: times.minutes });
  return { date: times.date ? end.toFormat("yyyy-MM-dd") : "", clock: end.toFormat("HH:mm") };
}

/** An end the host set stays where it is; any other keeps its distance from the start. */
export function withCopyStart(times: CopyTimes, change: Partial<ClockTime>): CopyTimes {
  const next = { ...times, ...change };
  // The length stays, so a new time of day can change how many days it runs across.
  return change.clock && next.minutes !== null ? { ...next, days: daysSpanned(change.clock, next.minutes) } : next;
}

export function withCopyEnd(times: CopyTimes, change: Partial<ClockTime>): CopyTimes {
  const shown = copyEnd(times);
  const next = { ...shown, ...change };
  // With no date yet, a new time of day moves the end, which still gets its date from the start.
  if (!times.date && !next.date && !times.end && times.clock && next.clock) {
    const past = minutesBetween({ date: ANY_DAY, clock: times.clock }, { date: ANY_DAY, clock: next.clock });
    // Counted from the copied days and not the last end, which a time still being typed may have moved.
    return { ...times, minutes: (times.days || (past > 0 ? 0 : 1)) * DAY_MINUTES + past };
  }
  if (!next.date && !next.clock) return { ...times, minutes: null, end: null };
  return { ...times, end: next };
}

/** Both as datetime-local values, "" while a part is missing. */
export const copyStartValue = (times: CopyTimes): string => joined(times);
export const copyEndValue = (times: CopyTimes): string => joined(copyEnd(times));

/** Whether an end is half filled in, which is neither an end nor none. */
export function copyEndIsPartial(times: CopyTimes): boolean {
  const { date, clock } = copyEnd(times);
  return !!times.date && !date !== !clock;
}

/** The co-hosts a copy starts with: the person who made the first event and the one making the copy are left out. */
export const copiedCoHosts = (hosts: EventHosts, viewerId: string): CoHost[] =>
  hosts.coHosts.filter(({ id }) => id !== viewerId && id !== hosts.maker?.id);

/** Who can be the contact on the day: anyone who can host for the group, and the co-hosts in the form. */
export function copyContactChoices(groupHosts: readonly ContactPerson[], coHosts: readonly CoHost[]): ContactPerson[] {
  const held = new Set(groupHosts.map((person) => person.id));
  return [...groupHosts, ...coHosts.flatMap(({ id, person }) => (person && !held.has(id) ? [person] : []))];
}

export interface CopiedItem {
  id: string;
  name: string;
  needed: number;
  everyDate: boolean;
}

/** The items to put on the new event's list, all added through one of its dates. */
export interface ItemsToAdd {
  /** The day to add them on, "YYYY-MM-DD". */
  date: string;
  items: { name: string; needed: number; everyDate: boolean }[];
}

/**
 * What the new event's list takes. A date's list can't change once the date has ended: an every-date item
 * then goes on from the first date still to end, and any other item belongs to the first date or to none.
 */
export function itemsToAdd(saved: Event, items: readonly Omit<CopiedItem, "id">[], timeZone: string, now: Date): ItemsToAdd | null {
  const isOpen = ({ start_time, end_time }: Pick<Event, "start_time" | "end_time">) =>
    (end_time ? Date.parse(end_time) : Date.parse(start_time) + DEFAULT_EVENT_DURATION_MS) > now.getTime();
  const repeats = !!saved.recurrence_frequency;
  if (isOpen(saved)) {
    const kept = items.map(({ name, needed, everyDate }) => ({ name, needed, everyDate: repeats && everyDate }));
    return kept.length > 0 ? { date: dayKey(saved.start_time, timeZone), items: kept } : null;
  }
  const kept = repeats ? items.filter((item) => item.everyDate) : [];
  if (kept.length === 0) return null;
  // A copy of a cancelled event is on.
  const on = { ...saved, is_cancelled: false, date_cancelled_at: null, cancel_hidden: false, event_cancelled_at: null, event_cancel_shown_until: null };
  // Longer than the longest step the form offers, 12 years.
  const horizon = DateTime.fromJSDate(now).plus({ years: 13 }).toJSDate();
  // A date longer than the step between dates can have started before now and still be open.
  const length = saved.end_time ? Date.parse(saved.end_time) - Date.parse(saved.start_time) : DEFAULT_EVENT_DURATION_MS;
  const open = expandOccurrences(on, timeZone, undefined, horizon, new Date(now.getTime() - length)).find(isOpen);
  return open
    ? { date: dayKey(open.start_time, timeZone), items: kept.map(({ name, needed }) => ({ name, needed, everyDate: true })) }
    : null;
}

/** Where the items still to add go once the database has refused their date. */
export type ItemsLater = (rest: ItemsToAdd["items"]) => ItemsToAdd | null;
