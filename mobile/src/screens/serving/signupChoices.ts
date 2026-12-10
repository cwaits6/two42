import { formatMonthDay, formatServingDate, listDates } from "@/shared/servingDates";

export type SignupChoice = { includeSpouse: boolean; extraDates: string[] };

export type Who = "both" | "me" | "spouse";

/** "Also serve Sun, Nov 22 and Sun, Nov 29?" */
export function alsoServe(extraDates: string[], today: string): string {
  return `Also serve ${listDates(extraDates, (d) => formatServingDate(d, today))}?`;
}

/** The heading over the choices: what is being asked, and nothing more. */
export function signupTitle(date: string, today: string, spouseName: string | null, extraDates: string[]): string {
  if (spouseName && extraDates.length > 0) return formatServingDate(date, today);
  if (spouseName) return `Who's serving ${formatMonthDay(date, today)}?`;
  return alsoServe(extraDates, today);
}

export function allWeeksLabel(extraDates: string[]): string {
  return extraDates.length === 1 ? "Yes, both weeks" : `Yes, all ${extraDates.length + 1} weeks`;
}

/** Who a date starts on when the viewer opens Change. */
export function whoIsOn(attendeeIds: string[], userId: string, spouseId: string): Who {
  const hasMe = attendeeIds.includes(userId);
  const hasSpouse = attendeeIds.includes(spouseId);
  return hasMe && hasSpouse ? "both" : hasSpouse ? "spouse" : "me";
}

export function attendeesFor(who: Who, userId: string, spouseId: string): string[] {
  return who === "both" ? [userId, spouseId] : who === "spouse" ? [spouseId] : [userId];
}

/** A person as the couple rule reads them. */
export type DatePerson = { id: string; family_id: string | null; relationship: string | null };

const COUPLE_RELATIONSHIPS = ["primary", "spouse"];

const isCoupleMember = (p: DatePerson) => p.family_id !== null && COUPLE_RELATIONSHIPS.includes(p.relationship ?? "");

/**
 * The people on a date the viewer's Change or Cancel leaves on it, as the web
 * app's route decides it: everyone who is neither the viewer nor the viewer's
 * spouse today. Someone who was the viewer's spouse when the date was taken
 * and is not now stays on it.
 */
export function othersWhoStay<T extends DatePerson>(viewer: DatePerson, attendees: T[]): T[] {
  return attendees.filter(
    (a) => a.id !== viewer.id && !(isCoupleMember(viewer) && isCoupleMember(a) && a.family_id === viewer.family_id),
  );
}

/**
 * Everyone the viewer's own-part cancel leaves on a date, as the web app's route
 * answers it: nobody when only the viewer and their spouse are on it, and
 * otherwise everyone but the viewer, their spouse included.
 */
export function whoStays<T extends DatePerson>(viewer: DatePerson, attendees: T[], hidden = 0): T[] {
  return othersWhoStay(viewer, attendees).length > 0 || hidden > 0 ? attendees.filter((a) => a.id !== viewer.id) : [];
}

/** "Lena Reyes stays on this date." for the names of the people a cancel leaves on it. */
export function staysLine(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} stays on this date.`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} stay on this date.`;
}

/**
 * What the viewer does with a taken date: nothing when it is not theirs,
 * Change when it is theirs and their spouse's to share, else Cancel. A date
 * someone else stays on is never changed, only left.
 */
export function ownDateAction(
  entry: { attendeeIds: string[]; createdBy: string; stays: string[] },
  userId: string,
  hasSpouse: boolean,
): "change" | "cancel" | null {
  const onIt = entry.attendeeIds.includes(userId);
  if (entry.stays.length > 0) return onIt ? "cancel" : null;
  if (!onIt && entry.createdBy !== userId) return null;
  return hasSpouse ? "change" : "cancel";
}
