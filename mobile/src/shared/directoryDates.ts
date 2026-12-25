// Copied from components/directory/utils.ts in the web app; keep the two in step.
import type { DirectoryPerson as DirectoryProfile, DirectoryHouseholdFull as FamilyDirectoryFull } from "@/data/types";

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function formatBirthdayShort(month: number, day: number): string {
  return `${MONTH_NAMES[month - 1]} ${day}`;
}

export function formatAnniversary(month: number, day: number, year: number | null): string {
  const monthDay = formatBirthdayShort(month, day);
  return year === null ? monthDay : `${monthDay}, ${year}`;
}

/** Whose number the household phone is: the spouse it points at, or the home's own. */
export function householdPhoneLabel(
  family: Pick<FamilyDirectoryFull, "phone_profile_id" | "members">,
): string {
  const owner = family.members.find((m) => m.id === family.phone_profile_id);
  const name = owner?.preferred_name || owner?.first_name;
  return name ? `${name}'s mobile` : "home";
}

/**
 * On one person's card, a number pointing at them is the mobile line already shown,
 * and a shared number gives way to their own home phone. A spouse's number is neither.
 */
export function showsHouseholdPhone(
  profile: Pick<DirectoryProfile, "id" | "phone_home">,
  family: Pick<FamilyDirectoryFull, "phone_profile_id">,
): boolean {
  if (family.phone_profile_id === profile.id) return false;
  return Boolean(family.phone_profile_id) || !profile.phone_home;
}

/** A gender turns "Child" into "Son" or "Daughter"; pass one only for a person who has a profile. */
export function relLabel(rel: string, gender?: "male" | "female" | null): string {
  switch (rel) {
    case "primary": return "Primary";
    case "spouse": return "Spouse";
    case "child": return gender === "male" ? "Son" : gender === "female" ? "Daughter" : "Child";
    case "parent": return "Parent";
    case "sibling": return "Sibling";
    default: return "Other";
  }
}

/** Resolve the best address to show in the detail sheet */
export function resolveAddress(
  member: DirectoryProfile,
  family: FamilyDirectoryFull | null,
) {
  const line1 = member.address_line1 ?? family?.address_line1 ?? null;
  const line2 = member.address_line2 ?? family?.address_line2 ?? null;
  const city = member.city ?? family?.city ?? null;
  const state = member.state ?? family?.state ?? null;
  const postal = member.postal_code ?? family?.postal_code ?? null;
  if (!line1 && !city) return null;
  return { line1, line2, city, state, postal };
}

export function calendarDate(date: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function daysUntilNextOccurrence(month: number, day: number, today: Date): number {
  return Math.round(
    (nextOccurrence(month, day, today).getTime() - today.getTime()) / 86400000,
  );
}

export function occurrenceThisYear(month: number, day: number, today: Date): Date {
  return new Date(today.getFullYear(), month - 1, day);
}

export function nextOccurrence(month: number, day: number, today: Date): Date {
  const thisYear = occurrenceThisYear(month, day, today);
  return thisYear >= today ? thisYear : new Date(today.getFullYear() + 1, month - 1, day);
}

export function isInCurrentMonth(month: number, day: number, today: Date): boolean {
  return occurrenceThisYear(month, day, today).getMonth() === today.getMonth();
}

export function formatOccurrence(month: number, day: number, today: Date): string {
  const date = isInCurrentMonth(month, day, today)
    ? occurrenceThisYear(month, day, today)
    : nextOccurrence(month, day, today);
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function monthCycle(currentMonth: number): number[] {
  return Array.from({ length: 12 }, (_, i) => ((currentMonth - 1 + i) % 12) + 1);
}

export function formatDaysUntil(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}
