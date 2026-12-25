// Copied from lib/directory/memberSince.ts in the web app; keep the two in step.
// Member since: when a person started coming to one group, a month and a year
// with an optional day. Pure, so the web and the phone app check a date and
// word it the same way; the database checks it again on every save.

export interface MemberSince {
  year: number;
  month: number;
  day: number | null;
}

/** What the three inputs hold; "" for a part not given. */
export interface MemberSinceParts {
  month: string;
  day: string;
  year: string;
}

export type MemberSinceErrors = Partial<Record<keyof MemberSinceParts, string>>;

/** One person's dates in one group. Everything but `since` is null unless the viewer leads the group. */
export interface MemberDates {
  since: MemberSince | null;
  origin: "filled" | "set" | "cleared" | null;
  changedBy: string | null;
  joined: { year: number; month: number } | null;
}

/** A row of `group_member_dates()`. */
export interface MemberDatesRow {
  profile_id: string;
  since_year: number | null;
  since_month: number | null;
  since_day: number | null;
  since_origin: string | null;
  changed_by: string | null;
  joined_year: number | null;
  joined_month: number | null;
}

export const MEMBER_SINCE_LABEL = "Member since";
export const JOINED_LABEL = "Joined two42";
export const MONTH_LABEL = "Month";
export const DAY_LABEL = "Day (optional)";
export const YEAR_LABEL = "Year";
export const NO_DATE = "No date";
export const MONTH_YEAR_NEEDED = "Choose a month and enter a year.";
export const DAY_NOT_IN_MONTH = "Enter a day that is in that month.";
export const DATE_IN_FUTURE = "Enter a date that isn't in the future.";
export const HIDDEN_OWN_HELP = "Your details are hidden from the directory, so this doesn't show there.";
export const FILLED_IN = "Filled in when they joined";

export function ownHelp(groupName: string): string {
  return `When you started coming to ${groupName}, even if that was before two42. Everyone in the group can see it. Choose No date to hide it.`;
}

export function leaderHelp(groupName: string): string {
  return `When they started coming to ${groupName}, even if that was before two42.`;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Sep 2015". The entry never shows the day, also when one is saved. */
export function formatMonthYear(year: number, month: number): string {
  return `${SHORT_MONTHS[month - 1]} ${year}`;
}

export function memberSinceParts(value: MemberSince | null): MemberSinceParts {
  if (!value) return { month: "", day: "", year: "" };
  return { month: String(value.month), day: value.day === null ? "" : String(value.day), year: String(value.year) };
}

function whole(text: string): number | null {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

/**
 * The errors for what was typed; none for a blank date, which is "No date".
 * `today` is the church's calendar day, "YYYY-MM-DD". Each error sits on the
 * part to correct, and one message never shows on two parts.
 */
export function memberSinceErrors(parts: MemberSinceParts, today: string): MemberSinceErrors {
  const monthText = parts.month.trim();
  const dayText = parts.day.trim();
  const yearText = parts.year.trim();
  if (!monthText && !dayText && !yearText) return {};

  const month = whole(monthText);
  const year = whole(yearText);
  const monthValid = month !== null && month >= 1 && month <= 12;
  const yearValid = year !== null && year >= 1900 && year <= 2100;
  if (!monthValid) return { month: MONTH_YEAR_NEEDED };
  if (!yearValid) return { year: MONTH_YEAR_NEEDED };

  const day = dayText ? whole(dayText) : null;
  if (dayText && (day === null || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate())) {
    return { day: DAY_NOT_IN_MONTH };
  }

  const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
  if (year > todayYear) return { year: DATE_IN_FUTURE };
  if (year === todayYear && month > todayMonth) return { month: DATE_IN_FUTURE };
  if (year === todayYear && month === todayMonth && day !== null && day > todayDay) return { day: DATE_IN_FUTURE };
  return {};
}

/** The date to save, null for "No date". Call it only on parts with no errors. */
export function memberSinceValue(parts: MemberSinceParts): MemberSince | null {
  const month = whole(parts.month);
  const year = whole(parts.year);
  if (month === null || year === null) return null;
  return { year, month, day: parts.day.trim() ? whole(parts.day) : null };
}

export function sameMemberSince(a: MemberSince | null, b: MemberSince | null): boolean {
  if (a === null || b === null) return a === b;
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

/** The message for a save the database refused with one of its date codes, on the part to correct. */
export function memberSinceRefusal(code: string | null | undefined): MemberSinceErrors | null {
  if (code === "MS002") return { month: MONTH_YEAR_NEEDED };
  if (code === "MS003") return { day: DAY_NOT_IN_MONTH };
  if (code === "MS004") return { year: DATE_IN_FUTURE };
  return null;
}

export function memberDatesByPerson(rows: readonly MemberDatesRow[]): Record<string, MemberDates> {
  const found: Record<string, MemberDates> = {};
  for (const row of rows) {
    const origin = row.since_origin;
    found[row.profile_id] = {
      since:
        row.since_year !== null && row.since_month !== null
          ? { year: row.since_year, month: row.since_month, day: row.since_day }
          : null,
      origin: origin === "filled" || origin === "set" || origin === "cleared" ? origin : null,
      changedBy: row.changed_by,
      joined:
        row.joined_year !== null && row.joined_month !== null
          ? { year: row.joined_year, month: row.joined_month }
          : null,
    };
  }
  return found;
}

/**
 * The line under the field in Edit member. `nameOf` answers only for a person
 * the leader can see by name, so nobody else is named; a date nobody ever set
 * or cleared has no line.
 */
export function memberSinceStatus(
  dates: MemberDates | undefined,
  nameOf: (profileId: string) => string | null,
): string | null {
  if (!dates || !dates.origin) return null;
  if (dates.origin === "filled") return dates.since ? FILLED_IN : null;
  const name = dates.changedBy ? nameOf(dates.changedBy) : null;
  if (!name) return null;
  return dates.origin === "cleared" ? `Cleared by ${name}` : `Set by ${name}`;
}
