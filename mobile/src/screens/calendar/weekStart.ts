import { getCalendars, getLocales } from "expo-localization";

import { localeWeekStart } from "@/shared/weekGrid";

/**
 * The first day of the week, 0 = Sunday through 6 = Saturday, from the
 * device calendar's `firstWeekday` (1 = Sunday through 7 = Saturday). The
 * phone's JavaScript engine may carry no week info of its own, so the
 * language's usual first day is only the fallback.
 */
export function firstDayOfWeek(firstWeekday: number | null | undefined, languageTag: string | undefined): number {
  if (typeof firstWeekday === "number" && Number.isInteger(firstWeekday) && firstWeekday >= 1 && firstWeekday <= 7) {
    return firstWeekday - 1;
  }
  return localeWeekStart(languageTag);
}

type DeviceRead = {
  calendars: () => readonly { firstWeekday: number | null }[];
  locales: () => readonly { languageTag: string }[];
};

/** The first day of the week this phone is set to; Sunday when the device can't be asked. */
export function deviceWeekStart(device: DeviceRead = { calendars: getCalendars, locales: getLocales }): number {
  try {
    return firstDayOfWeek(device.calendars()[0]?.firstWeekday, device.locales()[0]?.languageTag);
  } catch {
    return 0;
  }
}
