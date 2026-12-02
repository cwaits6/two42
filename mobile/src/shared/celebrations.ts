// Copied from components/directory/celebrations.ts in the web app; keep the two in step.
import { MONTH_NAMES, daysUntilNextOccurrence, isInCurrentMonth, monthCycle, occurrenceThisYear } from "./directoryDates";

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
