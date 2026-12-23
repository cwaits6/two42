// The web Directory's birthday and anniversary entries, built over the app's row shapes.
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { coupleName, showsAsCouple } from "@/shared/celebrations";
import { calendarDate, nextOccurrence } from "@/shared/directoryDates";
import { displayName } from "@/shared/names";
import { dayKey } from "@/shared/zone";

/** Midnight of today's date in the church's zone, which the birthday and anniversary lists count from. */
export function churchToday(zone: string, now = new Date()): Date {
  return calendarDate(dayKey(now.toISOString(), zone));
}

export interface BirthdayEntry {
  key: string;
  /** The person's profile, or the household of someone without an account. */
  open: `person:${string}` | `household:${string}`;
  name: string;
  month: number;
  day: number;
}

export interface AnniversaryEntry {
  key: string;
  open: `household:${string}`;
  coupleName: string;
  month: number;
  day: number;
  /** Null when the couple gave no year, so "Married" and the count are left out. */
  marriedYear: number | null;
  years: number | null;
}

/**
 * Everyone with a birthday on record. A hidden or blank birthday reaches the app as no month and day, and
 * a hidden person as a name and photo with none. A claimed household record is skipped: the profile speaks for that person.
 */
export function birthdayEntries(
  people: readonly DirectoryPerson[],
  households: readonly DirectoryHouseholdFull[],
  includeNonAttendees: boolean,
): BirthdayEntry[] {
  const result: BirthdayEntry[] = [];
  for (const person of people) {
    if (!person.birth_month || !person.birth_day) continue;
    result.push({
      key: `profile-${person.id}`,
      open: `person:${person.id}`,
      name: displayName(person),
      month: person.birth_month,
      day: person.birth_day,
    });
  }
  for (const household of households) {
    for (const record of household.family_members_list) {
      if (record.claimed_profile_id || !record.birth_month || !record.birth_day) continue;
      if (!record.is_class_member && !includeNonAttendees) continue;
      result.push({
        key: `fm-${record.id}`,
        open: `household:${household.id}`,
        name: displayName(record),
        month: record.birth_month,
        day: record.birth_day,
      });
    }
  }
  return result;
}

/** Every couple whose household has an anniversary on record. */
export function anniversaryEntries(households: readonly DirectoryHouseholdFull[], today: Date): AnniversaryEntry[] {
  const result: AnniversaryEntry[] = [];
  for (const household of households) {
    const { anniversary_month: month, anniversary_day: day, anniversary_year: year } = household;
    if (!month || !day || !showsAsCouple(household)) continue;
    result.push({
      key: household.id,
      open: `household:${household.id}`,
      coupleName: coupleName(household),
      month,
      day,
      marriedYear: year,
      years: year === null ? null : nextOccurrence(month, day, today).getFullYear() - year,
    });
  }
  return result;
}
