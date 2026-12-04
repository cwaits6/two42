// Copied from components/events/weekGrid.ts in the web app; keep the two in step.
// The Week view's day math: which days an event covers, where a week starts and how a range reads.
import { DateTime } from "luxon";

const LOCALE = "en-US";

export type Segment = {
  start: DateTime;
  end: DateTime | null;
  /** The event began on an earlier day, so this part starts at midnight. */
  continuesBefore: boolean;
  /** The event runs on past this day's end. */
  continuesAfter: boolean;
};

/**
 * The part of an event that falls on the calendar day `day`, or null when
 * none does. An event without an end, or whose end is not after its start,
 * belongs to its start day only; an end exactly at midnight does not reach
 * into the next day. Multi-day events are drawn once per day they touch.
 */
export function segmentOn(start: DateTime, end: DateTime | null, day: DateTime): Segment | null {
  const dayStart = day.startOf("day");
  const dayEnd = dayStart.plus({ days: 1 });
  if (!end || end.toMillis() <= start.toMillis()) {
    if (dayKey(start) !== dayKey(dayStart)) return null;
    return { start, end, continuesBefore: false, continuesAfter: false };
  }
  if (start.toMillis() >= dayEnd.toMillis() || end.toMillis() <= dayStart.toMillis()) return null;
  const continuesBefore = start.toMillis() < dayStart.toMillis();
  const continuesAfter = end.toMillis() > dayEnd.toMillis();
  return {
    start: continuesBefore ? dayStart : start,
    end: continuesAfter ? dayEnd : end,
    continuesBefore,
    continuesAfter,
  };
}

/** Calendar date as "YYYY-MM-DD", the key that buckets events into day columns. */
export function dayKey(date: DateTime): string {
  return date.toISODate() ?? "";
}

/** Midnight `days` calendar days from `date`'s day. */
export function addDays(date: DateTime, days: number): DateTime {
  return date.startOf("day").plus({ days });
}

/**
 * The locale's first day of the week, 0 = Sunday through 6 = Saturday.
 * Intl's week info is Monday = 1 through Sunday = 7; a runtime without it
 * falls back to Sunday; remove the fallback once every supported browser ships
 * Intl.Locale weekInfo.
 */
export function localeWeekStart(locale: string | undefined): number {
  try {
    const intlLocale = new Intl.Locale(locale ?? LOCALE) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo;
    if (info && info.firstDay >= 1 && info.firstDay <= 7) return info.firstDay % 7;
  } catch {
    // An unparseable locale tag; use the fallback.
  }
  return 0;
}

/** The seven midnights of the week that contains `anchor`, starting on `firstDay` (0 = Sunday). */
export function weekDays(anchor: DateTime, firstDay: number): DateTime[] {
  const offset = ((anchor.weekday % 7) - firstDay + 7) % 7;
  const first = addDays(anchor, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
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

export function formatTime(date: DateTime): string {
  return date.setLocale(LOCALE).toLocaleString({ hour: "numeric", minute: "2-digit" });
}

/** "Tue" */
export function weekdayShort(date: DateTime): string {
  return date.setLocale(LOCALE).toLocaleString({ weekday: "short" });
}

/** "Fri 7:00 PM": the day is needed when a range crosses midnight. */
export function formatDayTime(date: DateTime): string {
  return `${weekdayShort(date)} ${formatTime(date)}`;
}

/** True when the event's last moment falls on a later calendar day than its start. */
export function spansDays(start: DateTime, end: DateTime | null): boolean {
  if (!end || end.toMillis() <= start.toMillis()) return false;
  return dayKey(end.minus({ milliseconds: 1 })) !== dayKey(start);
}
