import { DateTime } from "luxon";

import type { Event } from "@/data/types";
import { formatDayTime, segmentOn, spansDays, weekDays, weekTitle } from "@/shared/weekGrid";
import { zoned } from "@/shared/zone";

const LOCALE = "en-US";

/** A period on screen: a month or a week, in the church's zone. */
export type Period = {
  /** Its days in whole weeks; a month runs from the week holding the 1st through the week holding its last day. */
  days: DateTime[];
  /** The first instant shown and the instant after the last day ends, for the read. */
  from: Date;
  to: Date;
  title: string;
  /** The day a period opens on: today when it is in the period, else its first day. */
  key: string;
};

export type PeriodUnit = "month" | "week";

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

/** The month containing `anchor`, as whole weeks starting on `firstDay` (0 = Sunday). */
export function monthPeriod(anchor: DateTime, today: DateTime, firstDay: number): Period {
  const monthStart = anchor.startOf("month");
  const first = weekDays(monthStart, firstDay)[0];
  const last = weekDays(monthStart.endOf("month"), firstDay)[0];
  const count = Math.round(last.diff(first, "days").days) + 7;
  return period(first, count, monthStart.setLocale(LOCALE).toFormat("LLLL yyyy"), today, (day) => day.month === monthStart.month);
}

/** The week containing `anchor`, starting on `firstDay` (0 = Sunday). */
export function weekPeriod(anchor: DateTime, today: DateTime, firstDay: number): Period {
  const days = weekDays(anchor, firstDay);
  return period(days[0], 7, weekTitle(days), today, () => true);
}

/** `anchor` moved by whole months or weeks. */
export function step(anchor: DateTime, unit: PeriodUnit, by: number): DateTime {
  return unit === "month" ? anchor.startOf("month").plus({ months: by }) : anchor.startOf("day").plus({ weeks: by });
}

/** The events on each of `days`, keyed "YYYY-MM-DD" in the church's zone; one that runs over several days is under each. */
export function datesByDay(events: Event[], zone: string, days: DateTime[]): Map<string, Event[]> {
  const byDay = new Map<string, Event[]>();
  for (const event of events) {
    const start = zoned(event.start_time, zone);
    const end = event.end_time ? zoned(event.end_time, zone) : null;
    for (const day of days) {
      if (!segmentOn(start, end, day)) continue;
      const key = day.toISODate()!;
      byDay.set(key, [...(byDay.get(key) ?? []), event]);
    }
  }
  return byDay;
}

/** "Fri 7:00 PM – Sun 12:00 PM" for an event that runs past its start day, so each day's row says when it began and ends; else null. */
export function spanLabel(event: Event, zone: string): string | null {
  const start = zoned(event.start_time, zone);
  const end = event.end_time ? zoned(event.end_time, zone) : null;
  if (!end || !spansDays(start, end)) return null;
  return `${formatDayTime(start)} – ${formatDayTime(end)}`;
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
