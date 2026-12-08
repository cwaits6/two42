// The rotation form's starting values, checks and columns, as the web's new and edit pages and RotationForm set them.

import type { LeaderRotation, RotationColumns } from "@/data/supperLeaderTypes";
import { rotationTitle } from "@/shared/rotationTitle";
import {
  endsOnOf,
  MAX_LENGTH_MONTHS,
  NEW_ROTATION,
  nextRotationValues,
  valuesFromRotation,
  type RotationValues,
} from "@/shared/rotationValues";

export type RotationErrors = Partial<Record<keyof RotationValues, string>>;

function whole(value: string, min: number, max: number): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** The web form's checks and words; a published rotation checks only what it can still change. */
export function rotationErrors(v: RotationValues, locked: boolean): RotationErrors {
  const errors: RotationErrors = {};
  if (!v.title.trim()) errors.title = "Enter a title.";
  if (!v.closesOn) errors.closesOn = "Choose when sign-ups close.";
  if (locked) return errors;
  if (!v.startsOn) errors.startsOn = "Choose a start date.";
  if (v.lengthMode === "months" && whole(v.lengthMonths, 1, MAX_LENGTH_MONTHS) === null) {
    errors.lengthMonths = `Enter 1 to ${MAX_LENGTH_MONTHS} months.`;
  }
  if (v.lengthMode === "end" && (!v.endsOn || v.endsOn < v.startsOn)) errors.endsOn = "Choose an end date after the start.";
  if (v.repeatKind === "weeks" && whole(v.repeatWeeks, 1, 12) === null) errors.repeatWeeks = "Enter 1 to 12 weeks.";
  if (!v.startTime) errors.startTime = "Choose a start time.";
  const min = whole(v.sizeMin, 2, 20);
  const max = whole(v.sizeMax, 2, 20);
  if (min === null) errors.sizeMin = "Enter 2 to 20 people.";
  if (max === null || (min !== null && max < min)) errors.sizeMax = "Enter 2 to 20, no fewer than the smallest.";
  return errors;
}

export function rotationColumns(v: RotationValues): RotationColumns {
  return {
    title: v.title.trim(),
    format: v.format,
    starts_on: v.startsOn,
    ends_on: endsOnOf(v),
    length_months: v.lengthMode === "months" ? Number(v.lengthMonths) : null,
    repeat_kind: v.repeatKind,
    repeat_weeks: v.repeatKind === "weeks" ? Number(v.repeatWeeks) : null,
    repeat_week_of_month: v.repeatKind === "monthly_weekday" ? Number(v.weekOfMonth) : null,
    weekday: Number(v.weekday),
    default_start_time: v.startTime,
    table_size_min: Number(v.sizeMin),
    table_size_max: Number(v.sizeMax),
    signup_closes_on: v.closesOn,
    allow_back_to_back_hosting: v.format === "new_tables" && v.backToBack,
    bring_list_enabled: v.bringList,
  };
}

export type Setup = {
  rotationId: string | null;
  previous: LeaderRotation | null;
  initial: RotationValues;
  locked: boolean;
  takenTitles: string[];
  subtitle: string | null;
};

/** The form's starting values, as the web's new and edit pages set them; null when the rotation can't be edited. */
export function formSetup(
  read: { rotation: LeaderRotation | null; takenTitles: string[] },
  ids: { rotationId?: string; fromId?: string },
): Setup | null {
  if (ids.rotationId) {
    if (!read.rotation || read.rotation.status === "ended") return null;
    const locked = read.rotation.status === "published";
    return {
      rotationId: read.rotation.id,
      previous: null,
      initial: valuesFromRotation(read.rotation),
      locked,
      takenTitles: read.takenTitles,
      subtitle: locked ? "Tables are published, so only the title, sign-up close date and what guests bring can change." : null,
    };
  }
  const previous = read.rotation?.status === "ended" ? read.rotation : null;
  const base = previous ? nextRotationValues(previous) : NEW_ROTATION;
  return {
    rotationId: null,
    previous,
    initial: { ...base, title: rotationTitle(base.startsOn, endsOnOf(base), read.takenTitles) },
    locked: false,
    takenTitles: read.takenTitles,
    subtitle: previous
      ? `Starts from ${previous.title}: the same format and settings. Its parties are asked to sign up again.`
      : "Set the dates, format and table size. The title and supper dates are filled in from them.",
  };
}

