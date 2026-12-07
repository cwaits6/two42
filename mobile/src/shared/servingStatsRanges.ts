// Copied from app/g/[groupId]/settings/teams/ServingStats.tsx in the web app; keep the two in step.
import type { StatsRange } from "./servingDates";

export const RANGES: { label: string; value: StatsRange }[] = [
  { label: "This year", value: "thisYear" },
  { label: "Last year", value: "lastYear" },
  { label: "Last 6 months", value: "6mo" },
  { label: "All time", value: "all" },
];
