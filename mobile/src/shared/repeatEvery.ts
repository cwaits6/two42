// Copied from lib/events/repeatEvery.ts in the web app; keep the two in step.
export const EVERY_LABEL = "Every";
export const EVERY_ERROR = "Enter a number from 1 to 12.";
export const EVERY_START = "1";

/** The whole number from 1 to 12 the field holds, or null. Only the forms hold this range. */
export function everyNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= 12 ? value : null;
}

const UNITS: Record<string, { one: string; many: string }> = {
  daily: { one: "daily", many: "days" },
  weekly: { one: "weekly", many: "weeks" },
  monthly: { one: "monthly", many: "months" },
  yearly: { one: "yearly", many: "years" },
};

/**
 * How an event repeats, in words; null for a frequency it doesn't know. A stored number above 12
 * is named as it is, and one below 1 reads as 1, which is how the dates treat it.
 */
export function repeatsLine(frequency: string, interval: number | null | undefined): string | null {
  const unit = UNITS[frequency];
  if (!unit) return null;
  return interval && interval > 1 ? `Repeats every ${interval} ${unit.many}` : `Repeats ${unit.one}`;
}
