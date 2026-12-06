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
