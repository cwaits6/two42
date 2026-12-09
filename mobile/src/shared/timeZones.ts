// Copied from components/admin/TimezoneSettings.tsx in the web app; keep the two in step.
import { DateTime } from "luxon";

export type TimeZoneOption = { value: string; label: string };

// Written out rather than asked of Intl: the trigger renders on the server and
// again in the browser, whose time zone names can differ.
const US_ZONE_NAMES: Record<string, string> = {
  "America/New_York": "Eastern Time (New York)",
  "America/Chicago": "Central Time (Chicago)",
  "America/Denver": "Mountain Time (Denver)",
  "America/Phoenix": "Arizona Time (Phoenix)",
  "America/Los_Angeles": "Pacific Time (Los Angeles)",
  "America/Anchorage": "Alaska Time (Anchorage)",
  "Pacific/Honolulu": "Hawaii Time (Honolulu)",
};

/** Listed first, in the order the country reads them. */
export const US_TIME_ZONES = Object.keys(US_ZONE_NAMES);

/**
 * What a person reads for a zone; the stored value stays the IANA id. US zones
 * by name, others as "London, Europe (UTC+01:00)" with the offset at `now`,
 * and a zone this runtime doesn't know as its id.
 */
export function timeZoneLabel(zone: string, now: DateTime = DateTime.now()): string {
  const named = US_ZONE_NAMES[zone];
  if (named) return named;
  const parts = zone.replaceAll("_", " ").split("/");
  const local = now.setZone(zone);
  if (parts.length === 1 || !local.isValid) return zone;
  return `${parts[parts.length - 1]}, ${parts[0]} (UTC${local.toFormat("ZZ")})`;
}
