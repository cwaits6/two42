// Copied from lib/analytics/recordUsage.ts in the web app; keep the two in step.
/** The kinds the database accepts; usageKinds.test.ts holds the migration's lists equal to this. */
export const USAGE_KINDS = ["view", "error"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];
