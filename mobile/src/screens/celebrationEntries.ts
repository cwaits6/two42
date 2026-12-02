// The web Directory's birthday and anniversary rules, rule for rule, over the app's row shapes.
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { nextOccurrence } from "@/shared/directoryDates";
import { displayName } from "@/shared/names";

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
 * A claimed household record names someone with an account. Unless that profile is among the household's
 * members, the viewer may not see them, so the record is never shown or named.
 */
function claimedButNotVisible(
  household: DirectoryHouseholdFull,
  record: DirectoryHouseholdFull["family_members_list"][number],
): boolean {
  return !!record.claimed_profile_id && !household.members.some((m) => m.id === record.claimed_profile_id);
}

/** The spouse a household can be named with. */
export function nameableSpouse(household: DirectoryHouseholdFull) {
  return (
    household.members.find((m) => m.relationship === "spouse") ||
    household.family_members_list.find((r) => r.relationship === "spouse" && !claimedButNotVisible(household, r))
  );
}

/**
 * A household with a spouse on record shows as a couple when the viewer can see at least one of the two.
 * A claimed spouse the viewer can't see still makes it a couple, since they may only be outside the
 * viewer's groups; the row then names the visible person alone.
 */
export function showsAsCouple(household: DirectoryHouseholdFull): boolean {
  const hasSpouse =
    household.members.some((m) => m.relationship === "spouse") ||
    household.family_members_list.some((r) => r.relationship === "spouse");
  const primaryVisible = household.members.some((m) => m.relationship === "primary");
  return hasSpouse && (primaryVisible || !!nameableSpouse(household));
}

/** "Frank & Susan Miller": the couple's first names and the household name. */
export function coupleName(household: DirectoryHouseholdFull): string {
  const primary = household.members.find((m) => m.relationship === "primary");
  const firsts = [primary, nameableSpouse(household)]
    .filter(Boolean)
    .map((p) => p!.preferred_name || p!.first_name)
    .filter(Boolean)
    .join(" & ");
  return firsts ? `${firsts} ${household.family_name}` : household.family_name;
}

/**
 * Everyone with a birthday on record. A hidden or blank birthday reaches the app as no month and day, and
 * an unlisted person not at all. A claimed household record is skipped: the profile speaks for that person.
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
