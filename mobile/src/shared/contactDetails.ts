// Copied from lib/directory/contactDetails.ts in the web app; keep the two in step.
// What a saved contact carries beyond the entry's own fields; mobile/src/shared/contactDetails.ts copies it, so it imports nothing.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

/** The church's calendar day at `now`, so a contact saved late in the evening carries the church's date. */
export function churchDay(now: Date, timeZone: string): CalendarDay {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

export interface ContactSource {
  savedOn: CalendarDay;
  /** The group whose directory the contact was saved from; null from the church-wide directory. */
  groupName: string | null;
  churchName: string;
}

function whereFrom({ groupName, churchName }: ContactSource): string {
  if (groupName && churchName) return `${groupName} at ${churchName}`;
  return groupName || churchName;
}

/** The contact's notes: "Added from two42 on Dec 17, 2026", then "<group> at <church>". */
export function contactNote(source: ContactSource): string {
  const { year, month, day } = source.savedOn;
  return [`Added from two42 on ${MONTHS[month - 1]} ${day}, ${year}`, whereFrom(source)].filter(Boolean).join("\n");
}

/** The one-line form, for a field that holds a single line. */
export function contactNoteLine(source: ContactSource): string {
  const { year, month } = source.savedOn;
  return ["two42", whereFrom(source), `${MONTHS[month - 1]} ${year}`].filter(Boolean).join(" · ");
}

interface AnniversaryHousehold {
  anniversary_month: number | null;
  anniversary_day: number | null;
  anniversary_year: number | null;
  members: { relationship: string | null }[];
  family_members_list: { relationship: string | null }[];
}

/**
 * The household's anniversary as a contact date, for the primary or spouse of a household the
 * directory shows it on: one with a spouse, the same rule as the household entry.
 */
export function contactAnniversary(
  person: { relationship: string | null },
  household: AnniversaryHousehold | null,
): { year: number | null; month: number; day: number } | null {
  if (!household?.anniversary_month || !household.anniversary_day) return null;
  if (person.relationship !== "primary" && person.relationship !== "spouse") return null;
  const hasSpouse =
    household.members.some((m) => m.relationship === "spouse") ||
    household.family_members_list.some((m) => m.relationship === "spouse");
  if (!hasSpouse) return null;
  return { year: household.anniversary_year, month: household.anniversary_month, day: household.anniversary_day };
}
