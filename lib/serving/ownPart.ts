/** A person as the couple rule reads them. */
export interface DatePerson {
  id: string;
  family_id: string | null;
  relationship: string | null;
}

const COUPLE_RELATIONSHIPS = ["primary", "spouse"];

function isCoupleMember(p: DatePerson): boolean {
  return p.family_id !== null && COUPLE_RELATIONSHIPS.includes(p.relationship ?? "");
}

/**
 * The people on a date a member's Change or Cancel leaves on it: everyone who
 * is neither the member nor the member's spouse today. A sign-up keeps the
 * people it was made with, so someone who was the member's spouse then and is
 * not now is still on the date, and it is not the member's to take them off.
 * Whether the spouse is on the team does not matter here.
 */
export function othersWhoStay<T extends DatePerson>(viewer: DatePerson, attendees: T[]): T[] {
  return attendees.filter(
    (a) =>
      a.id !== viewer.id &&
      !(isCoupleMember(viewer) && isCoupleMember(a) && a.family_id === viewer.family_id),
  );
}

/**
 * Everyone a member's own-part cancel leaves on a date: nobody when only the
 * member and their spouse are on it, since that cancel clears the date, and
 * otherwise everyone but the member, their spouse included.
 */
export function whoStays<T extends DatePerson>(viewer: DatePerson, attendees: T[]): T[] {
  return othersWhoStay(viewer, attendees).length > 0 ? attendees.filter((a) => a.id !== viewer.id) : [];
}

export type AttendeeRow<P extends DatePerson> = { profile_id: string; profiles: P | null };

/**
 * Everyone on a date as the couple rule reads them. A profile the reader
 * cannot see is nobody's spouse here, so that person stays on the date.
 */
export function peopleOn<P extends DatePerson>(rows: AttendeeRow<P>[] | null | undefined): (P | DatePerson)[] {
  return (rows ?? []).map((a) => a.profiles ?? { id: a.profile_id, family_id: null, relationship: null });
}

/** "Lena Reyes stays on this date." for the names of the people a cancel leaves on it. */
export function staysLine(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} stays on this date.`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} stay on this date.`;
}
