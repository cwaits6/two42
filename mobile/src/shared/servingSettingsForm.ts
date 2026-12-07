// Copied from components/serving/ServingSettingsDialog.tsx in the web app; keep the two in step.
import { MAX_EXTRA_WEEKS } from "./servingDates";

export const DAY_OPTIONS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label, dow) => ({
  value: dow,
  label,
}));

export const SCHEDULE_OPTIONS = [
  { value: "rolling", label: "Rolling" },
  { value: "set", label: "Set dates" },
] as const;

export const EXTRA_WEEKS_OPTIONS = Array.from({ length: MAX_EXTRA_WEEKS + 1 }, (_, n) => ({
  value: n,
  label: n === 0 ? "No" : `${n} more`,
}));
