import { DateTime } from "luxon";

import type { Event } from "@/data/types";
import { dayKey } from "@/shared/zone";

const LOCALE = "en-US";

/** A period on screen: a month or a week, in the church's zone. */
export type Period = {
  /** Its days, Sunday first; a month runs from the Sunday before the 1st to the Saturday after its last day. */
  days: DateTime[];
  /** The first instant shown and the instant after the last day ends, for the read. */
  from: Date;
  to: Date;
  title: string;
  /** The day a period opens on: today when it is in the period, else its first day. */
  key: string;
};

export type PeriodUnit = "month" | "week";

const weekStart = (date: DateTime) => date.startOf("day").minus({ days: date.weekday % 7 });

function period(first: DateTime, count: number, title: string, today: DateTime, inPeriod: (day: DateTime) => boolean): Period {
  const days = Array.from({ length: count }, (_, i) => first.plus({ days: i }));
  const todayKey = today.toISODate()!;
  const opening = days.find((day) => day.toISODate() === todayKey && inPeriod(day)) ?? days.find(inPeriod)!;
  return {
    days,
    from: first.toJSDate(),
    to: first.plus({ days: count }).toJSDate(),
    title,
    key: opening.toISODate()!,
  };
}

/** The month containing `anchor`, as whole weeks. */
export function monthPeriod(anchor: DateTime, today: DateTime): Period {
  const monthStart = anchor.startOf("month");
  const first = weekStart(monthStart);
  const last = weekStart(monthStart.endOf("month"));
  const count = Math.round(last.diff(first, "days").days) + 7;
  return period(first, count, monthStart.setLocale(LOCALE).toFormat("LLLL yyyy"), today, (day) => day.month === monthStart.month);
}

/** The Sunday-to-Saturday week containing `anchor`. */
export function weekPeriod(anchor: DateTime, today: DateTime): Period {
  const first = weekStart(anchor);
  const days = Array.from({ length: 7 }, (_, i) => first.plus({ days: i }));
  return period(first, 7, weekTitle(days), today, () => true);
}

/** `anchor` moved by whole months or weeks. */
export function step(anchor: DateTime, unit: PeriodUnit, by: number): DateTime {
  return unit === "month" ? anchor.startOf("month").plus({ months: by }) : anchor.startOf("day").plus({ weeks: by });
}

const monthShort = (date: DateTime) => date.setLocale(LOCALE).toFormat("LLL");

/** "Sep 27 – Oct 3, 2026"; the month is repeated only when it changes, the year only across a year end. */
export function weekTitle(days: DateTime[]): string {
  const first = days[0];
  const last = days[days.length - 1];
  if (first.year !== last.year) {
    return `${monthShort(first)} ${first.day}, ${first.year} – ${monthShort(last)} ${last.day}, ${last.year}`;
  }
  const end = first.month === last.month ? `${last.day}` : `${monthShort(last)} ${last.day}`;
  return `${monthShort(first)} ${first.day} – ${end}, ${last.year}`;
}

/** The dates on each day, keyed "YYYY-MM-DD" in the church's zone. */
export function datesByDay(events: Event[], zone: string): Map<string, Event[]> {
  const byDay = new Map<string, Event[]>();
  for (const event of events) {
    const key = dayKey(event.start_time, zone);
    byDay.set(key, [...(byDay.get(key) ?? []), event]);
  }
  return byDay;
}

/** What a screen reader says for a day: "Today, Tuesday, November 25, 2 events". */
export function dayLabel(day: DateTime, count: number, today: DateTime): string {
  const events = count === 0 ? "no events" : count === 1 ? "1 event" : `${count} events`;
  return `${day.hasSame(today, "day") ? "Today, " : ""}${dayTitle(day)}, ${events}`;
}

/** "Tuesday, November 25", the heading over a day's events. */
export function dayTitle(day: DateTime): string {
  return day.setLocale(LOCALE).toFormat("cccc, LLLL d");
}

/** "Tue", or "T" where a column is too narrow for three letters. */
export function weekdayName(day: DateTime, narrow: boolean): string {
  return day.setLocale(LOCALE).toFormat(narrow ? "ccccc" : "ccc");
}
