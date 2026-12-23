import type { RsvpStatus } from "@/data/types";
import { LATE_ANSWER, LATE_COUNTS, repliesClosed, spotsRefusal, type SpotSettings } from "@/shared/spots";

/** What the spots of a date are worked out from. Dates are the ids replies are saved under. */
export type SpotFacts = {
  settings: (date: string) => SpotSettings;
  /** Everyone whose answer is Going, with a spot or not. */
  going: (date: string) => string[];
  holderOf: (id: string) => string;
  /** How many others a household brings, saved or not yet given. */
  othersOf: (date: string, holder: string) => number;
  /** Who waits before this phone has answered, first in line first. */
  seededWaiting: (date: string) => string[];
};

export type SpotSave = {
  ids: readonly string[];
  next: RsvpStatus | null;
  /** What each of `ids` held. */
  held: (id: string) => RsvpStatus | null;
  holder: string;
  /** The household's others and childcare once saved, and as stored. */
  counts: { othersFrom: number; othersTo: number; rises: boolean };
  /** A host answering for themselves after replies closed. */
  isHostsOwn: boolean;
};

/** A date's spots and waiting list, under the rules the database keeps. */
export function createDemoSpots(facts: SpotFacts) {
  const orders = new Map<string, Map<string, number>>();
  const ordersOn = (date: string) => {
    const held = orders.get(date) ?? new Map(facts.seededWaiting(date).map((id, i) => [id, i + 1]));
    orders.set(date, held);
    return held;
  };
  const takenWith = (date: string, waiting: ReadonlyMap<string, number>) => {
    const placed = facts.going(date).filter((id) => !waiting.has(id));
    const holders = new Set(placed.map(facts.holderOf));
    return placed.length + [...holders].reduce((total, holder) => total + facts.othersOf(date, holder), 0);
  };
  const hasSpot = (date: string, waiting: ReadonlyMap<string, number>, holder: string) =>
    facts.going(date).some((id) => !waiting.has(id) && facts.holderOf(id) === holder);

  /** Everyone still waiting, once the first answers that fit have moved in: a reply, a limit or a deletion may have made room. */
  const waitingOn = (date: string): Map<string, number> => {
    const waiting = ordersOn(date);
    const going = new Set(facts.going(date));
    for (const id of [...waiting.keys()]) if (!going.has(id)) waiting.delete(id);
    const limit = facts.settings(date).spot_limit;
    if (limit === null) waiting.clear();
    else {
      for (const order of [...new Set(waiting.values())].sort((a, b) => a - b)) {
        const people = [...waiting].filter(([, held]) => held === order).map(([id]) => id);
        const holder = facts.holderOf(people[0]);
        const size = people.length + (hasSpot(date, waiting, holder) ? 0 : facts.othersOf(date, holder));
        if (size <= limit - takenWith(date, waiting)) for (const id of people) waiting.delete(id);
      }
    }
    return waiting;
  };

  return {
    waitingOn,
    taken: (date: string) => takenWith(date, waitingOn(date)),
    /** Each waiting person's place among the answers. */
    positions(date: string): Map<string, number> {
      const waiting = waitingOn(date);
      const line = [...new Set(waiting.values())].sort((a, b) => a - b);
      return new Map([...waiting].map(([id, order]) => [id, line.indexOf(order) + 1]));
    },
    /** What stops a save, as the app shows it, or null. */
    refusal(date: string, { ids, next, held, holder, counts, isHostsOwn }: SpotSave, now = new Date()): string | null {
      const settings = facts.settings(date);
      if (repliesClosed(settings, now) && !isHostsOwn) {
        if (next !== null && next !== "no" && ids.some((id) => held(id) !== next)) return LATE_ANSWER;
        if (counts.rises) return LATE_COUNTS;
      }
      const waiting = waitingOn(date);
      if (settings.spot_limit === null || next !== "yes" || !hasSpot(date, waiting, holder)) return null;
      const left = Math.max(settings.spot_limit - takenWith(date, waiting), 0);
      return counts.othersTo - counts.othersFrom > left ? spotsRefusal("SP001", String(left)) : null;
    },
    /** Puts people newly Going behind everyone waiting, with their household's answer when it waits; those that fit move in at once. */
    place(date: string, added: readonly string[]) {
      if (added.length === 0 || facts.settings(date).spot_limit === null) return;
      const waiting = ordersOn(date);
      const holder = facts.holderOf(added[0]);
      const own = [...waiting].filter(([id]) => facts.holderOf(id) === holder && !added.includes(id)).map(([, order]) => order);
      const order = own.length > 0 ? Math.min(...own) : Math.max(0, ...waiting.values()) + 1;
      for (const id of added) waiting.set(id, order);
      waitingOn(date);
    },
  };
}
