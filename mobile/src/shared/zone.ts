// Copied from lib/time/zone.ts in the web app; keep the two in step.
// Pure time-zone helpers. Every function takes the zone explicitly so a
// server in UTC, a browser in Tokyo and a test under any TZ= all produce the
// org's wall-clock time. No server imports: client components use these too.

import { DateTime } from "luxon";

const LOCALE = "en-US";

/**
 * A zone this runtime's Intl can format in. The database is the gate on what
 * gets stored (an exact IANA name); this accepts everything it stores plus
 * what Intl tolerates on its own, so a stored zone is never refused on read.
 */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** An instant read in `zone`. */
export function zoned(iso: string, zone: string): DateTime {
  return DateTime.fromISO(iso, { zone, locale: LOCALE });
}

/**
 * A datetime-local value (`YYYY-MM-DDTHH:mm`) read as wall-clock time in
 * `zone`, as the UTC ISO string the database stores. A time inside a
 * spring-forward gap moves ahead to the first valid minute; an autumn
 * repeat takes its first occurrence.
 */
export function localToUTCISO(local: string, zone: string): string {
  return new Date(Math.min(...readings(local, zone))).toISOString();
}

/**
 * `local` as the first instant after `after`, for an end typed in an autumn repeat, which is not
 * always an hour long. A start typed in a spring-forward gap can leave no such reading: an hour on.
 */
export function localToUTCISOAfter(local: string, zone: string, after: number): string {
  const all = readings(local, zone);
  const later = all.filter((instant) => instant > after);
  return new Date(later.length ? Math.min(...later) : Math.min(...all) + 3_600_000).toISOString();
}

/** Every instant that reads as `local` in `zone`. */
function readings(local: string, zone: string): number[] {
  const dt = zoned(local, zone);
  if (!dt.isValid) throw new RangeError(`Not a datetime-local value in ${zone}: ${local}`);
  // Luxon picks between two using the zone's offset when it's called, so its answer varies by season.
  return dt.getPossibleOffsets().map((candidate) => candidate.toMillis());
}

/** The datetime-local value (`YYYY-MM-DDTHH:mm`) that shows an instant's wall-clock time in `zone`. */
export function isoToLocalInput(iso: string, zone: string): string {
  return zoned(iso, zone).toFormat("yyyy-LL-dd'T'HH:mm");
}

/** An instant formatted in `zone` with Intl options, always en-US. */
export function formatInZone(iso: string, zone: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(iso).toLocaleString(LOCALE, { ...options, timeZone: zone });
}

/** "7:00 PM" */
export function formatEventTime(iso: string, zone: string): string {
  return formatInZone(iso, zone, { hour: "numeric", minute: "2-digit" });
}

/** "Tuesday, September 29, 2026" */
export function formatEventDate(iso: string, zone: string): string {
  return formatInZone(iso, zone, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/** "7:00 PM – 8:30 PM", or the start alone without an end. */
export function formatEventRange(startIso: string, endIso: string | null, zone: string): string {
  const start = formatEventTime(startIso, zone);
  return endIso ? `${start} – ${formatEventTime(endIso, zone)}` : start;
}

/** The calendar date in `zone` as "YYYY-MM-DD", the key that buckets events into days. */
export function dayKey(iso: string, zone: string): string {
  return zoned(iso, zone).toISODate() ?? "";
}
