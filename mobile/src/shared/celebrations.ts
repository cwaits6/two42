// Copied from components/directory/celebrations.ts in the web app; keep the two in step.
import type { DirectoryHouseholdFull as FamilyDirectoryFull } from "@/data/types";
import { MONTH_NAMES, daysUntilNextOccurrence, isInCurrentMonth, monthCycle, occurrenceThisYear } from "./directoryDates";
import { nameableSpouse } from "./householdPeople";

interface RecurringDate {
  month: number;
  day: number;
}

export interface CelebrationSection<T> {
  label: string;
  entries: T[];
}

export type CelebrationWhen = "week" | "month" | "all";

export function isThisWeek(month: number, day: number, today: Date): boolean {
  return daysUntilNextOccurrence(month, day, today) < 7;
}

/**
 * A household with a spouse on record shows as a couple when the viewer can
 * see at least one of the two. A claimed spouse the viewer can't see still
 * makes it a couple, since they may only be outside the viewer's groups; the
 * row then names the visible person alone.
 */
export function showsAsCouple(family: FamilyDirectoryFull): boolean {
  const hasSpouse =
    family.members.some((m) => m.relationship === "spouse") ||
    family.family_members_list.some((fm) => fm.relationship === "spouse");
  const primaryVisible = family.members.some((m) => m.relationship === "primary");
  return hasSpouse && (primaryVisible || !!nameableSpouse(family));
}

/** "Frank & Susan Miller" — the couple's first names plus the family name */
export function coupleName(family: FamilyDirectoryFull): string {
  const primary = family.members.find((m) => m.relationship === "primary");
  const firsts = [primary, nameableSpouse(family)]
    .filter(Boolean)
    .map((p) => p!.preferred_name || p!.first_name)
    .filter(Boolean)
    .join(" & ");
  return firsts ? `${firsts} ${family.family_name}` : family.family_name;
}

function thisWeek<T extends RecurringDate>(entries: readonly T[], today: Date): T[] {
  const daysUntil = (e: T) => daysUntilNextOccurrence(e.month, e.day, today);
  return entries
    .filter((e) => isThisWeek(e.month, e.day, today))
    .sort((a, b) => daysUntil(a) - daysUntil(b));
}

function thisMonth<T extends RecurringDate>(
  entries: readonly T[],
  today: Date,
): CelebrationSection<T>[] {
  const date = (e: T) => occurrenceThisYear(e.month, e.day, today);
  const inMonth = entries
    .filter((e) => isInCurrentMonth(e.month, e.day, today))
    .sort((a, b) => date(a).getTime() - date(b).getTime());
  const week = (e: T) => isThisWeek(e.month, e.day, today);
  const passed = (e: T) => date(e) < today;
  return [
    { label: "This week", entries: inMonth.filter(week) },
    { label: "Later this month", entries: inMonth.filter((e) => !week(e) && !passed(e)) },
    { label: "Earlier this month", entries: inMonth.filter(passed) },
  ];
}

function byMonth<T extends RecurringDate>(
  entries: readonly T[],
  today: Date,
): CelebrationSection<T>[] {
  const currentMonth = today.getMonth() + 1;
  return monthCycle(currentMonth).map((month) => ({
    label: `${MONTH_NAMES[month - 1]}${month === currentMonth ? " — this month" : ""}`,
    entries: entries.filter((e) => e.month === month).sort((a, b) => a.day - b.day),
  }));
}

export function celebrationSections<T extends RecurringDate>(
  entries: readonly T[],
  when: CelebrationWhen,
  today: Date,
): CelebrationSection<T>[] {
  const sections =
    when === "week"
      ? [{ label: "This week", entries: thisWeek(entries, today) }]
      : when === "month"
        ? thisMonth(entries, today)
        : byMonth(entries, today);
  return sections.filter((s) => s.entries.length > 0);
}
