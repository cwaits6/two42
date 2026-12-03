// Copied from components/directory/utils.ts in the web app; keep the two in step.
export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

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
