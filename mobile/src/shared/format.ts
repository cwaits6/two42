import { DateTime } from "luxon";

import { dayKey, formatInZone } from "./zone";

/** "Good morning" until noon, "Good afternoon" until six, then "Good evening", on the phone's clock. */
export function greeting(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** "Today · Tue, Nov 25", "Tomorrow · Wed, Nov 26", else "Thu, Nov 27", in the church's zone. */
export function dayHeading(iso: string, zone: string, now: Date = new Date()): string {
  const date = formatInZone(iso, zone, { weekday: "short", month: "short", day: "numeric" });
  const today = DateTime.fromJSDate(now, { zone }).toISODate();
  const tomorrow = DateTime.fromJSDate(now, { zone }).plus({ days: 1 }).toISODate();
  const day = dayKey(iso, zone);
  if (day === today) return `Today · ${date}`;
  if (day === tomorrow) return `Tomorrow · ${date}`;
  return date;
}

/** "Nov 22", with the year when it is not this year. */
export function shortDate(iso: string, zone: string, now: Date = new Date()): string {
  const sameYear = DateTime.fromISO(iso, { zone }).year === DateTime.fromJSDate(now, { zone }).year;
  return formatInZone(iso, zone, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Weekday and day of the month for a date tile: { weekday: "TUE", day: "25" }. */
export function dateTile(iso: string, zone: string): { weekday: string; day: string } {
  return {
    weekday: formatInZone(iso, zone, { weekday: "short" }).toUpperCase(),
    day: formatInZone(iso, zone, { day: "numeric" }),
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "March 14", or nothing for an incomplete date. */
export function monthDay(month: number | null | undefined, day: number | null | undefined): string {
  if (!month || !day || month < 1 || month > 12) return "";
  return `${MONTHS[month - 1]} ${day}`;
}

export function addressLines(a: {
  address_line1: string | null;
  address_line2?: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
}): string {
  const street = [a.address_line1, a.address_line2].filter(Boolean).join(", ");
  const place = [a.city, [a.state, a.postal_code].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [street, place].filter(Boolean).join("\n");
}
