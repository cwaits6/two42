// Copied from lib/analytics/usage.ts in the web app; keep the two in step.
import type { UsageKind } from "./usageKinds";

export const USAGE_PERIODS = [7, 30, 90] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];

/** The web page's period when none is chosen. */
export const DEFAULT_PERIOD: UsagePeriod = 30;

/** A count below this is hidden: in a small church it can point at one person. */
export const SMALLEST_SHOWN = 5;
export const HIDDEN_COUNT = `fewer than ${SMALLEST_SHOWN}`;

export type UsageTotal = { kind: string; pattern: string; total: number };
export type RankedUsage = { pattern: string; shown: string };

/**
 * Views and errors, most first. A hidden count sorts after every shown one,
 * by pattern, so its place in the list does not give its value away.
 */
export function rankUsage(rows: UsageTotal[]): Record<UsageKind, RankedUsage[]> {
  const rank = (kind: UsageKind): RankedUsage[] => {
    const ofKind = rows.filter((row) => row.kind === kind);
    const byPattern = (a: UsageTotal, b: UsageTotal) => a.pattern.localeCompare(b.pattern);
    const shown = ofKind
      .filter((row) => row.total >= SMALLEST_SHOWN)
      .sort((a, b) => b.total - a.total || byPattern(a, b))
      .map((row) => ({ pattern: row.pattern, shown: row.total.toLocaleString("en-US") }));
    const hidden = ofKind
      .filter((row) => row.total < SMALLEST_SHOWN)
      .sort(byPattern)
      .map((row) => ({ pattern: row.pattern, shown: HIDDEN_COUNT }));
    return [...shown, ...hidden];
  };
  return { view: rank("view"), error: rank("error") };
}
