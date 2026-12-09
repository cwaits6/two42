import { DateTime } from "luxon";

import { timeZoneLabel, US_TIME_ZONES, type TimeZoneOption } from "@/shared/timeZones";

import { IANA_TIME_ZONES } from "./timeZoneList";

/** The zones this runtime knows, or the written-out list where its Intl can't say. */
function knownZones(): readonly string[] {
  const intl = Intl as { supportedValuesOf?: (key: "timeZone") => string[] };
  try {
    const listed = intl.supportedValuesOf?.("timeZone");
    if (listed && listed.length > 0) return listed;
  } catch {
    // Hermes builds without the method throw or leave it out; either way the written list stands in.
  }
  return IANA_TIME_ZONES;
}

/**
 * The web's options: the US zones, then every other zone. `current` stays listed even when the list
 * lacks it, so the church's own zone always shows as chosen.
 */
export function timeZoneOptions(current: string, now: DateTime = DateTime.now()): TimeZoneOption[] {
  const rest = knownZones().filter((zone) => !US_TIME_ZONES.includes(zone));
  const zones = [...US_TIME_ZONES, ...rest];
  if (!zones.includes(current)) zones.unshift(current);
  return zones.map((value) => ({ value, label: timeZoneLabel(value, now) }));
}

/** Options whose label or id holds every word typed, in any order. */
export function filterTimeZones(options: TimeZoneOption[], query: string): TimeZoneOption[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return options;
  return options.filter((option) => {
    const haystack = `${option.label} ${option.value} ${option.value.replaceAll("_", " ")}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
