// Copied from lib/events/headCounts.ts in the web app; keep the two in step.
/** What an event asks with a Going answer, as stored on the row its answers name: the series for any of its dates. */
export interface HeadCountSettings {
  ask_head_counts: boolean;
  allow_others: boolean;
  /** Most others one household can bring, adults and kids together. */
  others_limit: number;
  ask_childcare: boolean;
}

export const HEAD_COUNT_SETTING_COLUMNS = "ask_head_counts, allow_others, others_limit, ask_childcare";

export const NO_HEAD_COUNT_SETTINGS: HeadCountSettings = {
  ask_head_counts: false,
  allow_others: false,
  others_limit: 1,
  ask_childcare: false,
};

export const OTHERS_LIMIT_MIN = 1;
export const OTHERS_LIMIT_MAX = 9;

/** The counts one household, or one person with none, gives with a Going answer. */
export interface AnswerCounts {
  others_adults: number;
  others_kids: number;
  childcare_kids: number;
}

export const NO_COUNTS: AnswerCounts = { others_adults: 0, others_kids: 0, childcare_kids: 0 };

/** A stored set: `profile_id` holds it only for a person with no household. */
export type CountsRow = AnswerCounts & {
  family_id: string | null;
  profile_id: string | null;
  /** In a host's list, the waiting answer it is shown under; null or left out for the household's Going entry. */
  waiting_order?: number | null;
};

export const COUNTS_COLUMNS = "family_id, profile_id, others_adults, others_kids, childcare_kids";

/** The totals for one date. `childcare_kids` is null for anyone who is not a host. */
export interface HeadCountTotals {
  adults: number;
  kids: number;
  others: number;
  childcare_kids: number | null;
}

export const asksForOthers = (s: HeadCountSettings): boolean => s.ask_head_counts && s.allow_others;
export const asksAboutChildcare = (s: HeadCountSettings): boolean => s.ask_head_counts && s.ask_childcare;

/** Whether a Going answer has anything to fill in. With head counts alone it does not: the people chosen are the count. */
export function asksWithGoing(settings: HeadCountSettings): boolean {
  return asksForOthers(settings) || asksAboutChildcare(settings);
}

/** The set as it counts now: what a setting turned off hides is left out, and childcare never passes the kids coming. */
export function shownCounts(counts: AnswerCounts, settings: HeadCountSettings, kidsGoing: number): AnswerCounts {
  const others = asksForOthers(settings);
  const othersKids = others ? counts.others_kids : 0;
  return {
    others_adults: others ? counts.others_adults : 0,
    others_kids: othersKids,
    childcare_kids: asksAboutChildcare(settings) ? Math.min(counts.childcare_kids, kidsGoing + othersKids) : 0,
  };
}

/** The stored set once its household's answers have changed, as the database settles it. */
export function settledCounts(counts: AnswerCounts, going: number, kidsGoing: number): AnswerCounts {
  if (going === 0) return NO_COUNTS;
  return { ...counts, childcare_kids: Math.min(counts.childcare_kids, kidsGoing + counts.others_kids) };
}

/** How many of the household are Going, and how many of those are kids, once each of `ids` holds `next`. */
export function goingOnceSaved(
  statuses: Readonly<Record<string, string | null | undefined>>,
  kidIds: readonly string[],
  ids: readonly string[] = [],
  next: string | null = null,
): { going: number; kids: number } {
  const held = { ...statuses, ...Object.fromEntries(ids.map((id) => [id, next])) };
  const going = Object.keys(held).filter((id) => held[id] === "yes");
  return { going: going.length, kids: going.filter((id) => kidIds.includes(id)).length };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const adultsLine = (n: number) => plural(n, "adult", "adults");
export const kidsLine = (n: number) => plural(n, "kid", "kids");
export const includesOthersLine = (n: number) => `Includes ${plural(n, "other", "others")} coming`;
export const childcareTotalLine = (n: number) => `${kidsLine(n)} ${n === 1 ? "needs" : "need"} childcare`;
export const othersLimitLine = (limit: number) => `You can bring up to ${plural(limit, "other", "others")}.`;
export const CHILDCARE_OVER_KIDS = "Enter no more kids than are coming.";

/** "Others coming: 1 adult, 2 kids" and "Childcare: 1 kid", each left out when it is none. */
export function countsLines(counts: AnswerCounts): string[] {
  const others = [
    counts.others_adults > 0 ? adultsLine(counts.others_adults) : null,
    counts.others_kids > 0 ? kidsLine(counts.others_kids) : null,
  ].filter(Boolean);
  return [
    ...(others.length > 0 ? [`Others coming: ${others.join(", ")}`] : []),
    ...(counts.childcare_kids > 0 ? [`Childcare: ${kidsLine(counts.childcare_kids)}`] : []),
  ];
}

const othersOf = (counts: AnswerCounts) => counts.others_adults + counts.others_kids;

/**
 * What stops a Going answer from saving. `saved` is the set as it was opened: a
 * number of others above a limit lowered since is no error until it goes up.
 */
export function countErrors(
  draft: AnswerCounts,
  saved: AnswerCounts,
  settings: HeadCountSettings,
  kidsGoing: number,
): { others?: string; childcare?: string } {
  const others = asksForOthers(settings) ? othersOf(draft) : 0;
  const kidsComing = kidsGoing + (asksForOthers(settings) ? draft.others_kids : 0);
  return {
    ...(others > settings.others_limit && others > othersOf(saved) ? { others: othersLimitLine(settings.others_limit) } : {}),
    ...(asksAboutChildcare(settings) && draft.childcare_kids > kidsComing ? { childcare: CHILDCARE_OVER_KIDS } : {}),
  };
}

/** The counts a save sends: only what the event asks for, so a hidden count keeps its stored value. */
export function askedCounts(counts: AnswerCounts, settings: HeadCountSettings): Partial<AnswerCounts> {
  return {
    ...(asksForOthers(settings) ? { others_adults: counts.others_adults, others_kids: counts.others_kids } : {}),
    ...(asksAboutChildcare(settings) ? { childcare_kids: counts.childcare_kids } : {}),
  };
}

/** `askedCounts()` as `rsvp_set_for()` takes them. */
export function countArgs(counts: AnswerCounts, settings: HeadCountSettings) {
  return {
    ...(asksForOthers(settings) ? { _others_adults: counts.others_adults, _others_kids: counts.others_kids } : {}),
    ...(asksAboutChildcare(settings) ? { _childcare_kids: counts.childcare_kids } : {}),
  };
}

/** The line for a count the database refused, or null for any other failure. */
export function countRefusal(code: string | undefined, settings: HeadCountSettings): string | null {
  if (code === "HC001") return othersLimitLine(settings.others_limit);
  if (code === "HC002") return CHILDCARE_OVER_KIDS;
  return null;
}

/** The set that is someone's own: their household's, or theirs when they have no household. */
export function countsFor(rows: readonly CountsRow[], personId: string, familyId: string | null): CountsRow | null {
  return rows.find((row) => (familyId ? row.family_id === familyId : row.profile_id === personId)) ?? null;
}

/** One entry of a host's list: a household's people, or one person with none. `counts` is null where it has none to show. */
export interface HouseholdEntry<P> {
  key: string;
  people: P[];
  counts: CountsRow | null;
}

type Placed = { id: string; family_id: string | null };

/** People grouped by household, in the order their first person comes, each with its set. */
export function householdEntries<P extends Placed>(people: readonly P[], sets: readonly CountsRow[]): HouseholdEntry<P>[] {
  const entries = new Map<string, HouseholdEntry<P>>();
  for (const person of people) {
    const key = person.family_id ?? person.id;
    const held = entries.get(key);
    if (held) held.people.push(person);
    else entries.set(key, { key, people: [person], counts: countsFor(sets, person.id, person.family_id) });
  }
  return [...entries.values()];
}
