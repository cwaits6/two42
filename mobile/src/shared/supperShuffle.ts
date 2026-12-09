// Copied from lib/supperClub/shuffle.ts in the web app; keep the two in step.
// The Supper club shuffle: parties into tables, and who hosts each supper.
// Pure and seeded, so a seed always gives the same draft. The draft it
// returns is what supper_drafts.body stores and supper_tables_publish()
// checks.

export const SUPPER_FORMATS = ["same_table_one_host", "same_table_rotating", "new_tables"] as const;
export type SupperFormat = (typeof SUPPER_FORMATS)[number];

export interface ShuffleParty {
  id: string;
  size: 1 | 2;
  canHost: boolean;
  /** How many fit at their table, their own party included. */
  seats: number | null;
  preferredDateId: string | null;
  unavailableDateIds: string[];
}

export interface DraftHost {
  rotationDateId: string;
  partyId: string | null;
}

export interface DraftTable {
  key: string;
  /** The published table this is, once published. */
  tableId: string | null;
  /** Set when tables change each supper; null for a table kept for the whole rotation. */
  rotationDateId: string | null;
  partyIds: string[];
  hosts: DraftHost[];
}

export interface Draft {
  version: 1;
  seed: number;
  tables: DraftTable[];
}

export interface ShuffleInput {
  format: SupperFormat;
  parties: ShuffleParty[];
  /** The rotation's dates, in date order. */
  dateIds: string[];
  tableSize: { min: number; max: number };
  allowBackToBack: boolean;
  /** Parties who shared a table before, kept apart where possible. */
  pastPairs: [string, string][];
  seed: number;
}

/** mulberry32: a small seeded generator, uniform on [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

const OVER_SEATS = 1000;
const LONE_SINGLE = 1.5;
const REPEAT_PAIR = 1;

interface Slot {
  /** Parties the search never moves: a table's one host. */
  fixed: string[];
  members: string[];
}

interface SeatRules {
  byId: Map<string, ShuffleParty>;
  capacity: (partyIds: string[]) => number;
  /** False when a table may not be left as it would be, e.g. with no host. */
  allowed: (partyIds: string[]) => boolean;
  seenPairs: Set<string>;
}

function people(ids: string[], byId: Map<string, ShuffleParty>): number {
  return ids.reduce((sum, id) => sum + (byId.get(id)?.size ?? 0), 0);
}

function score(slots: Slot[], rules: SeatRules): number {
  const all = slots.map((s) => [...s.fixed, ...s.members]);
  const counts = all.map((ids) => people(ids, rules.byId));
  const mean = counts.reduce((a, b) => a + b, 0) / Math.max(1, counts.length);
  const singlesTotal = all.flat().filter((id) => rules.byId.get(id)?.size === 1).length;
  let total = 0;
  all.forEach((ids, i) => {
    total += Math.max(0, counts[i] - rules.capacity(ids)) * OVER_SEATS;
    total += (counts[i] - mean) ** 2;
    const singles = ids.filter((id) => rules.byId.get(id)?.size === 1).length;
    if (singles === 1 && singlesTotal > 1) total += LONE_SINGLE;
    for (let a = 0; a < ids.length; a++) {
      for (let b = a + 1; b < ids.length; b++) {
        if (rules.seenPairs.has(pairKey(ids[a], ids[b]))) total += REPEAT_PAIR;
      }
    }
  });
  return total;
}

// Twelve starts find a seating with no repeat tablemates, where one exists,
// on seeds where six did not; a large rotation still shuffles well under a second.
const ATTEMPTS = 12;

/**
 * Seats the movable parties several times from different seeded starts and
 * keeps the best. One move or swap at a time cannot carry two parties across
 * together, so the starts are what try the other groupings.
 */
function seat(base: Slot[], guests: string[], rules: SeatRules, rng: () => number): Slot[] {
  let best: Slot[] = [];
  let bestScore = Infinity;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const slots = base.map((s) => ({ fixed: [...s.fixed], members: [...s.members] }));
    const result = seatOnce(slots, guests, rules, rng);
    const s = score(result, rules);
    if (s < bestScore - 1e-9) {
      best = result;
      bestScore = s;
    }
  }
  return best;
}

/**
 * Places the movable parties, then improves the seating one move or swap at
 * a time, trying them in a seeded order, until nothing improves.
 */
function seatOnce(slots: Slot[], guests: string[], rules: SeatRules, rng: () => number): Slot[] {
  const order = [
    ...shuffled(guests.filter((id) => rules.byId.get(id)?.size === 2), rng),
    ...shuffled(guests.filter((id) => rules.byId.get(id)?.size !== 2), rng),
  ];
  for (const id of order) {
    let best = -1;
    let bestFill = Infinity;
    slots.forEach((slot, i) => {
      const ids = [...slot.fixed, ...slot.members];
      const fill = (people(ids, rules.byId) + (rules.byId.get(id)?.size ?? 0)) / Math.max(1, rules.capacity(ids));
      if (fill < bestFill) {
        bestFill = fill;
        best = i;
      }
    });
    if (best >= 0) slots[best].members.push(id);
  }

  let current = score(slots, rules);
  for (let round = 0; round < 200; round++) {
    let improved = false;
    const candidates: [number, number, number, number][] = [];
    slots.forEach((from, fi) =>
      from.members.forEach((_, mi) =>
        slots.forEach((to, ti) => {
          if (ti === fi) return;
          candidates.push([fi, mi, ti, -1]);
          to.members.forEach((__, mj) => candidates.push([fi, mi, ti, mj]));
        })
      )
    );
    for (const [fi, mi, ti, mj] of shuffled(candidates, rng)) {
      const next = slots.map((s) => ({ fixed: s.fixed, members: [...s.members] }));
      const [moving] = next[fi].members.splice(mi, 1);
      if (mj >= 0) {
        const [back] = next[ti].members.splice(mj, 1, moving);
        next[fi].members.push(back);
      } else {
        next[ti].members.push(moving);
      }
      if (!rules.allowed([...next[fi].fixed, ...next[fi].members])) continue;
      if (!rules.allowed([...next[ti].fixed, ...next[ti].members])) continue;
      const s = score(next, rules);
      if (s < current - 1e-9) {
        slots.splice(0, slots.length, ...next);
        current = s;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  return slots;
}

/**
 * How many tables: enough that none goes over the table size, and, picking
 * hosts with the most seats first, enough seats for everyone. Never more
 * than there are hosts.
 */
function tableCount(totalPeople: number, max: number, hostSeats: number[]): number {
  if (hostSeats.length === 0) return Math.max(1, Math.ceil(totalPeople / max));
  const sorted = [...hostSeats].sort((a, b) => b - a);
  let n = Math.max(1, Math.ceil(totalPeople / max));
  while (n < sorted.length && sorted.slice(0, n).reduce((a, b) => a + b, 0) < totalPeople) n += 1;
  return Math.min(n, sorted.length);
}

/** Whether every table holds no more people than its seats. */
function fitsSeats(slots: Slot[], byId: Map<string, ShuffleParty>, capacity: (ids: string[]) => number): boolean {
  return slots.every((slot) => {
    const ids = [...slot.fixed, ...slot.members];
    return people(ids, byId) <= capacity(ids);
  });
}

function seenFrom(pastPairs: [string, string][]): Set<string> {
  return new Set(pastPairs.map(([a, b]) => pairKey(a, b)));
}

function sameTable(input: ShuffleInput, rng: () => number): DraftTable[] {
  const byId = new Map(input.parties.map((p) => [p.id, p]));
  const total = people(input.parties.map((p) => p.id), byId);
  const hosts = shuffled(
    input.parties.filter((p) => p.canHost),
    rng
  ).sort((a, b) => (b.seats ?? 0) - (a.seats ?? 0));
  const n = tableCount(total, input.tableSize.max, hosts.map((h) => h.seats ?? 0));
  const seenPairs = seenFrom(input.pastPairs);

  if (input.format === "same_table_one_host") {
    const seatWith = (count: number) => {
      const chosen = hosts.slice(0, count);
      const chosenIds = new Set(chosen.map((h) => h.id));
      const slots: Slot[] =
        chosen.length > 0
          ? chosen.map((h) => ({ fixed: [h.id], members: [] }))
          : Array.from({ length: count }, () => ({ fixed: [], members: [] }));
      const capacity = (ids: string[]) => {
        const host = ids.map((id) => byId.get(id)).find((p) => p && chosenIds.has(p.id));
        return host?.seats ?? input.tableSize.max;
      };
      const seated = seat(
        slots,
        input.parties.filter((p) => !chosenIds.has(p.id)).map((p) => p.id),
        { byId, capacity, allowed: () => true, seenPairs },
        rng
      );
      return { seated, capacity };
    };
    // Seats add up without fitting when parties can't split across tables
    // (two five-seat tables can't take three couples), so try another host.
    let pick = seatWith(n);
    for (let more = n + 1; !fitsSeats(pick.seated, byId, pick.capacity) && more <= hosts.length; more++) {
      const next = seatWith(more);
      if (fitsSeats(next.seated, byId, next.capacity)) pick = next;
    }
    return pick.seated.map((slot, i) => ({
      key: `t${i + 1}`,
      tableId: null,
      rotationDateId: null,
      partyIds: [...slot.fixed, ...slot.members],
      hosts: input.dateIds.map((d) => ({ rotationDateId: d, partyId: slot.fixed[0] ?? null })),
    }));
  }

  // Hosts take turns: every host is dealt round-robin, so each table starts
  // with one, and the search keeps at least one at every table.
  const hostIds = new Set(hosts.map((h) => h.id));
  const capacity = (ids: string[]) => {
    const seats = ids.filter((id) => hostIds.has(id)).map((id) => byId.get(id)?.seats ?? 0);
    return seats.length > 0 ? Math.min(...seats) : input.tableSize.max;
  };
  const allowed = (ids: string[]) => hosts.length === 0 || ids.some((id) => hostIds.has(id));
  const seatWith = (count: number) => {
    const slots: Slot[] = Array.from({ length: count }, () => ({ fixed: [], members: [] }));
    hosts.forEach((h, i) => slots[i % count].members.push(h.id));
    return seat(
      slots,
      input.parties.filter((p) => !hostIds.has(p.id)).map((p) => p.id),
      { byId, capacity, allowed, seenPairs },
      rng
    );
  };
  const fits = (slots: Slot[]) => slots.every((slot) => people(slot.members, byId) <= capacity(slot.members));
  // Every host at a table takes a turn, so a table holds its smallest host's
  // seats; when it can't, more tables spread the small hosts out.
  let seated = seatWith(n);
  for (let more = n + 1; !fits(seated) && more <= hosts.length; more++) {
    const next = seatWith(more);
    if (fits(next)) seated = next;
  }

  return seated.map((slot, i) => {
    const partyIds = [...slot.members];
    const tableHosts = partyIds.filter((id) => hostIds.has(id));
    const turns = new Map(tableHosts.map((id) => [id, 0]));
    const order = shuffled(tableHosts, rng);
    const assigned = input.dateIds.map((d) => {
      if (order.length === 0) return { rotationDateId: d, partyId: null };
      const fewest = Math.min(...order.map((id) => turns.get(id) ?? 0));
      const due = order.filter((id) => turns.get(id) === fewest);
      const pick = due.find((id) => byId.get(id)?.preferredDateId === d) ?? due[0];
      turns.set(pick, fewest + 1);
      return { rotationDateId: d, partyId: pick };
    });
    return { key: `t${i + 1}`, tableId: null, rotationDateId: null, partyIds, hosts: assigned };
  });
}

/** Free hosts on a date, and how many tables it needs. */
function hostsFor(input: ShuffleInput, dateId: string, total: number) {
  const free = input.parties.filter((p) => p.canHost && !p.unavailableDateIds.includes(dateId));
  return { free, needed: tableCount(total, input.tableSize.max, free.map((p) => p.seats ?? 0)) };
}

/** How many of the ranked hosts a date takes: the tables needed, then more until their seats hold everyone. */
function hostCount(ranked: ShuffleParty[], needed: number, total: number): number {
  let count = Math.min(needed, ranked.length);
  while (count < ranked.length && ranked.slice(0, count).reduce((a, p) => a + (p.seats ?? 0), 0) < total) count += 1;
  return count;
}

// Bounds the search for a host order; a rotation too large to search falls
// back to the date-by-date pick, which may give someone two in a row.
const PLAN_NODES = 5000;

/**
 * Hosts for every date with nobody hosting two suppers in a row, or null when
 * there is no such order within the search bound. Dates are tried in order,
 * each with its smallest host sets, or with `anySize` larger ones too, fairest first.
 */
function planHosts(input: ShuffleInput, anySize: boolean): string[][] | null {
  const total = people(input.parties.map((p) => p.id), new Map(input.parties.map((p) => [p.id, p])));
  const tie = new Map(shuffled(input.parties.map((p) => p.id), mulberry32(input.seed ^ 0x5bd1e995)).map((id, i) => [id, i]));
  const hosted = new Map<string, number>();
  const plan: string[][] = [];
  let nodes = 0;

  const visit = (index: number, previous: Set<string>): boolean => {
    if (index === input.dateIds.length) return true;
    const { free, needed } = hostsFor(input, input.dateIds[index], total);
    const nextDate = input.dateIds[index + 1];
    const awayNext = (p: ShuffleParty) => (nextDate && p.unavailableDateIds.includes(nextDate) ? 0 : 1);
    const pool = free
      .filter((p) => !previous.has(p.id))
      .sort(
        (a, b) =>
          (hosted.get(a.id) ?? 0) - (hosted.get(b.id) ?? 0) ||
          awayNext(a) - awayNext(b) ||
          (tie.get(a.id) ?? 0) - (tie.get(b.id) ?? 0)
      );
    for (const set of hostSets(pool, free.length, needed, input.parties, anySize, () => ++nodes <= PLAN_NODES)) {
      set.forEach((p) => hosted.set(p.id, (hosted.get(p.id) ?? 0) + 1));
      plan.push(set.map((p) => p.id));
      if (visit(index + 1, new Set(plan[index]))) return true;
      plan.pop();
      set.forEach((p) => hosted.set(p.id, (hosted.get(p.id) ?? 0) - 1));
      if (nodes > PLAN_NODES) return false;
    }
    return false;
  };
  return visit(0, new Set()) ? plan : null;
}

/** Whether these hosts' tables can seat everyone with no couple split. */
function seatsWholeParties(hosts: ShuffleParty[], parties: ShuffleParty[]): boolean {
  const spare = hosts.map((h) => (h.seats ?? 0) - h.size);
  const guests = parties.filter((p) => !hosts.includes(p));
  const couples = guests.filter((p) => p.size === 2).length;
  return (
    spare.every((n) => n >= 0) &&
    spare.reduce((a, n) => a + Math.floor(n / 2), 0) >= couples &&
    spare.reduce((a, n) => a + n, 0) >= guests.reduce((a, p) => a + p.size, 0)
  );
}

/**
 * Host sets drawn from a date's rested hosts, smallest first and in the
 * pool's order: as many as the date needs, with seats for everyone. A pool
 * that is every free host may fall short of seats, as the date-by-date pick may.
 */
function* hostSets(
  pool: ShuffleParty[],
  freeCount: number,
  needed: number,
  parties: ShuffleParty[],
  /** Go on to larger sets once the smallest are used up. */
  anySize: boolean,
  /** Called for each set weighed; false stops the search. */
  spend: () => boolean
): Generator<ShuffleParty[]> {
  if (pool.length === 0) {
    if (freeCount === 0) yield [];
    return;
  }
  if (needed > pool.length) {
    if (pool.length === freeCount) yield [...pool];
    return;
  }
  let yielded = false;
  let stopped = false;
  const pick: number[] = [];
  function* choose(size: number, from: number): Generator<ShuffleParty[]> {
    if (pick.length === size) {
      if (!spend()) {
        stopped = true;
        return;
      }
      const set = pick.map((i) => pool[i]);
      if (seatsWholeParties(set, parties)) yield set;
      return;
    }
    for (let i = from; i <= pool.length - (size - pick.length) && !stopped; i++) {
      pick.push(i);
      yield* choose(size, i + 1);
      pick.pop();
    }
  }
  for (let size = needed; size <= pool.length && (anySize || !yielded) && !stopped; size++) {
    for (const set of choose(size, 0)) {
      yielded = true;
      yield set;
    }
  }
  if (!yielded && !stopped && pool.length === freeCount) yield [...pool];
}

function newTables(input: ShuffleInput, rng: () => number): DraftTable[] {
  const greedy = newTablesWith(input, rng, null);
  if (input.allowBackToBack || !greedy.doubled) return greedy.tables;
  // Larger host sets are searched apart, so they can't use up the smaller sets' search.
  const plan = planHosts(input, false) ?? planHosts(input, true);
  return plan ? newTablesWith(input, mulberry32(input.seed), plan).tables : greedy.tables;
}

/**
 * Tables for each date, picking hosts date by date, or taking each date's
 * hosts from `plan`. `doubled` says whether someone hosts two in a row.
 */
function newTablesWith(
  input: ShuffleInput,
  rng: () => number,
  plan: string[][] | null
): { tables: DraftTable[]; doubled: boolean } {
  const byId = new Map(input.parties.map((p) => [p.id, p]));
  const total = people(input.parties.map((p) => p.id), byId);
  const seenPairs = seenFrom(input.pastPairs);
  const hosted = new Map<string, number>();
  let previousHosts = new Set<string>();
  let doubled = false;
  const tables: DraftTable[] = [];

  input.dateIds.forEach((dateId, index) => {
    const { free, needed } = hostsFor(input, dateId, total);
    const rested = input.allowBackToBack ? free : free.filter((p) => !previousHosts.has(p.id));
    // Fewest suppers hosted first; then a host who can't host the next
    // supper anyway, which leaves more hosts rested for it.
    const nextDate = input.dateIds[index + 1];
    const awayNext = (p: ShuffleParty) => (nextDate && p.unavailableDateIds.includes(nextDate) ? 0 : 1);
    const fair = (pool: ShuffleParty[]) =>
      shuffled(pool, rng).sort(
        (a, b) => (hosted.get(a.id) ?? 0) - (hosted.get(b.id) ?? 0) || awayNext(a) - awayNext(b)
      );
    const planned = plan ? plan[index].map((id) => byId.get(id)!) : [];
    const rest = (pool: ShuffleParty[]) => pool.filter((p) => !planned.includes(p));
    // Someone hosts two in a row only when there are too few hosts otherwise.
    const ranked = [...planned, ...fair(rest(rested)), ...fair(rest(free.filter((p) => !rested.includes(p))))];
    const count = plan ? planned.length : hostCount(ranked, needed, total);
    const seatWith = (n: number) => {
      const chosen = ranked.slice(0, n);
      const chosenIds = new Set(chosen.map((h) => h.id));
      const slots: Slot[] =
        chosen.length > 0
          ? chosen.map((h) => ({ fixed: [h.id], members: [] }))
          : [{ fixed: [], members: [] }];
      const capacity = (ids: string[]) => {
        const host = ids.find((id) => chosenIds.has(id));
        return (host && byId.get(host)?.seats) || input.tableSize.max;
      };
      const seated = seat(
        slots,
        input.parties.filter((p) => !chosenIds.has(p.id)).map((p) => p.id),
        { byId, capacity, allowed: () => true, seenPairs },
        rng
      );
      return { chosen, chosenIds, seated, capacity };
    };
    let pick = seatWith(count);
    for (let more = count + 1; !fitsSeats(pick.seated, byId, pick.capacity) && more <= ranked.length; more++) {
      const next = seatWith(more);
      if (fitsSeats(next.seated, byId, next.capacity)) pick = next;
    }
    const { chosen, chosenIds, seated } = pick;
    chosen.forEach((h) => hosted.set(h.id, (hosted.get(h.id) ?? 0) + 1));
    if (chosen.some((h) => previousHosts.has(h.id))) doubled = true;

    seated.forEach((slot, i) => {
      const partyIds = [...slot.fixed, ...slot.members];
      for (let a = 0; a < partyIds.length; a++) {
        for (let b = a + 1; b < partyIds.length; b++) seenPairs.add(pairKey(partyIds[a], partyIds[b]));
      }
      tables.push({
        key: `${dateId}:${i + 1}`,
        tableId: null,
        rotationDateId: dateId,
        partyIds,
        hosts: [{ rotationDateId: dateId, partyId: slot.fixed[0] ?? null }],
      });
    });
    previousHosts = chosenIds;
  });
  return { tables, doubled };
}

export function shuffle(input: ShuffleInput): Draft {
  const rng = mulberry32(input.seed);
  const tables = input.format === "new_tables" ? newTables(input, rng) : sameTable(input, rng);
  return { version: 1, seed: input.seed, tables };
}

// ── Warnings ────────────────────────────────────────────────────────────────

export interface TableWarnings {
  overSeats: boolean;
  /** A date at this table with nobody hosting. */
  noHost: boolean;
  /** Pairs of parties at this table who already shared one. */
  repeatPairs: [string, string][];
  /** Hosts here who also hosted the supper before. */
  backToBack: string[];
}

export interface DraftWarnings {
  tables: Record<string, TableWarnings>;
  tooFewHosts: boolean;
  /** Dates with no table, when tables change each supper. */
  datesWithoutTables: string[];
}

/** Whether publish would refuse the draft: a supper with no host, or a date with no table. */
export function blocksPublish(warnings: DraftWarnings): boolean {
  return warnings.datesWithoutTables.length > 0 || Object.values(warnings.tables).some((w) => w.noHost);
}

export function partyPeople(draftTable: DraftTable, parties: Map<string, ShuffleParty>): number {
  return draftTable.partyIds.reduce((sum, id) => sum + (parties.get(id)?.size ?? 0), 0);
}

/**
 * The most people a table holds: its host's seats, or the fewest of its hosts' when they take turns.
 * A held supper's host no longer limits it.
 */
export function tableSeats(
  draftTable: DraftTable,
  parties: Map<string, ShuffleParty>,
  heldSuppers: ReadonlySet<string> = new Set()
): number | null {
  const ahead = draftTable.hosts.filter((h) => !heldAt(draftTable, h.rotationDateId, heldSuppers));
  const hostIds = [...new Set(ahead.map((h) => h.partyId).filter((id): id is string => Boolean(id)))];
  const seats = hostIds.map((id) => parties.get(id)?.seats ?? 0);
  return seats.length > 0 ? Math.min(...seats) : null;
}

/**
 * Hosts needed: people divided by the table size, rounded up. For tables that
 * change each supper, each supper needs that many of its own.
 */
export function hostsNeeded(totalPeople: number, tableSizeMax: number): number {
  return totalPeople === 0 ? 0 : Math.ceil(totalPeople / Math.max(1, tableSizeMax));
}

export function tooFewHosts(
  format: SupperFormat,
  parties: ShuffleParty[],
  dateIds: string[],
  tableSizeMax: number
): boolean {
  const needed = hostsNeeded(
    parties.reduce((sum, p) => sum + p.size, 0),
    tableSizeMax
  );
  const hosts = parties.filter((p) => p.canHost);
  if (format !== "new_tables" || dateIds.length === 0) return hosts.length < needed;
  return dateIds.some((d) => hosts.filter((p) => !p.unavailableDateIds.includes(d)).length < needed);
}

/** The key of a published table's supper on one date, as in `heldSuppers`. */
export function supperKey(tableId: string, rotationDateId: string): string {
  return `${tableId}:${rotationDateId}`;
}

export function draftWarnings(
  draft: Draft,
  input: Pick<ShuffleInput, "format" | "parties" | "dateIds" | "tableSize" | "allowBackToBack" | "pastPairs">,
  /** Suppers already held: they keep the host they had, so need none here. */
  heldSuppers: ReadonlySet<string> = new Set()
): DraftWarnings {
  const parties = new Map(input.parties.map((p) => [p.id, p]));
  const seen = seenFrom(input.pastPairs);
  const dateOrder = new Map(input.dateIds.map((d, i) => [d, i]));
  const ordered = [...draft.tables].sort(
    (a, b) => (dateOrder.get(a.rotationDateId ?? "") ?? -1) - (dateOrder.get(b.rotationDateId ?? "") ?? -1)
  );
  const hostsByDate = new Map<string, Set<string>>();
  draft.tables.forEach((t) =>
    t.hosts.forEach((h) => {
      if (!h.partyId) return;
      if (!hostsByDate.has(h.rotationDateId)) hostsByDate.set(h.rotationDateId, new Set());
      hostsByDate.get(h.rotationDateId)!.add(h.partyId);
    })
  );

  const tables: Record<string, TableWarnings> = {};
  for (const t of ordered) {
    const seats = tableSeats(t, parties, heldSuppers);
    const expected = input.format === "new_tables" ? (t.rotationDateId ? [t.rotationDateId] : []) : input.dateIds;
    const held = (d: string) => t.tableId !== null && heldSuppers.has(supperKey(t.tableId, d));
    const noHost = expected.some((d) => !held(d) && !t.hosts.some((h) => h.rotationDateId === d && h.partyId));
    const repeatPairs: [string, string][] = [];
    for (let a = 0; a < t.partyIds.length; a++) {
      for (let b = a + 1; b < t.partyIds.length; b++) {
        if (seen.has(pairKey(t.partyIds[a], t.partyIds[b]))) repeatPairs.push([t.partyIds[a], t.partyIds[b]]);
      }
    }
    const backToBack: string[] = [];
    if (input.format === "new_tables" && !input.allowBackToBack && t.rotationDateId) {
      const i = dateOrder.get(t.rotationDateId) ?? 0;
      const before = i > 0 ? hostsByDate.get(input.dateIds[i - 1]) : undefined;
      t.hosts.forEach((h) => {
        if (h.partyId && before?.has(h.partyId)) backToBack.push(h.partyId);
      });
    }
    tables[t.key] = {
      overSeats: seats !== null && partyPeople(t, parties) > seats,
      noHost,
      repeatPairs,
      backToBack,
    };
    if (input.format === "new_tables") {
      for (let a = 0; a < t.partyIds.length; a++) {
        for (let b = a + 1; b < t.partyIds.length; b++) seen.add(pairKey(t.partyIds[a], t.partyIds[b]));
      }
    }
  }
  return {
    tables,
    tooFewHosts: tooFewHosts(input.format, input.parties, input.dateIds, input.tableSize.max),
    datesWithoutTables:
      input.format === "new_tables" ? input.dateIds.filter((d) => !draft.tables.some((t) => t.rotationDateId === d)) : [],
  };
}

// ── Manual changes to a draft ───────────────────────────────────────────────

function withTables(draft: Draft, tables: DraftTable[]): Draft {
  return { ...draft, tables };
}

function without(t: DraftTable, partyId: string): DraftTable {
  return {
    ...t,
    partyIds: t.partyIds.filter((id) => id !== partyId),
    hosts: t.hosts.map((h) => (h.partyId === partyId ? { ...h, partyId: null } : h)),
  };
}

/**
 * Moves a party to another table. A host who moves leaves their dates with no
 * host; a table the last party leaves is gone, since publish refuses an empty
 * one, unless one of its suppers has happened: publish refuses a draft without
 * that table. Other empty tables stay: they are held tables whose parties withdrew.
 */
export function moveParty(
  draft: Draft,
  fromKey: string,
  partyId: string,
  toKey: string,
  heldSuppers: ReadonlySet<string> = new Set()
): Draft {
  if (fromKey === toKey) return draft;
  const to = draft.tables.find((t) => t.key === toKey);
  const from = draft.tables.find((t) => t.key === fromKey);
  if (!to || !from || !from.partyIds.includes(partyId) || to.rotationDateId !== from.rotationDateId) return draft;
  return withTables(
    draft,
    draft.tables
      .map((t) => {
        if (t.key === fromKey) return without(t, partyId);
        if (t.key === toKey) return { ...t, partyIds: [...t.partyIds, partyId] };
        return t;
      })
      .filter(
        (t) => t.key !== fromKey || t.partyIds.length > 0 || anyHeld(t, t.hosts.map((h) => h.rotationDateId), heldSuppers)
      )
  );
}

/** Reads a "move:key" or "swap:key:partyId" choice; a new-tables key carries its own colon, party ids do not. */
export function parseMoveChoice(choice: string): { kind: "move" | "swap"; key: string; other: string } {
  const rest = choice.slice(choice.indexOf(":") + 1);
  if (choice.startsWith("move:")) return { kind: "move", key: rest, other: "" };
  const cut = rest.lastIndexOf(":");
  return { kind: "swap", key: rest.slice(0, cut), other: rest.slice(cut + 1) };
}

/**
 * Swaps two parties at different tables; each takes the other's hosting. A
 * supper whose new party didn't offer to host it is left with no host.
 */
export function swapParties(
  draft: Draft,
  keyA: string,
  partyA: string,
  keyB: string,
  partyB: string,
  parties: Map<string, ShuffleParty>
): Draft {
  if (keyA === keyB) return draft;
  const a = draft.tables.find((t) => t.key === keyA);
  const b = draft.tables.find((t) => t.key === keyB);
  if (!a || !b || !a.partyIds.includes(partyA) || !b.partyIds.includes(partyB) || a.rotationDateId !== b.rotationDateId) {
    return draft;
  }
  const swap = (t: DraftTable, out: string, into: string): DraftTable => ({
    ...t,
    partyIds: t.partyIds.map((id) => (id === out ? into : id)),
    hosts: t.hosts.map((h) => (h.partyId === out ? { ...h, partyId: canHostOn(into, h.rotationDateId) ? into : null } : h)),
  });
  const canHostOn = (partyId: string, rotationDateId: string) => {
    const p = parties.get(partyId);
    return Boolean(p?.canHost && !p.unavailableDateIds.includes(rotationDateId));
  };
  return withTables(
    draft,
    draft.tables.map((t) => (t.key === keyA ? swap(t, partyA, partyB) : t.key === keyB ? swap(t, partyB, partyA) : t))
  );
}

/** Makes a party at the table its host: for one date, or for every date when none is given. */
export function setTableHost(draft: Draft, key: string, partyId: string, rotationDateId?: string): Draft {
  return withTables(
    draft,
    draft.tables.map((t) => {
      if (t.key !== key || !t.partyIds.includes(partyId)) return t;
      return {
        ...t,
        hosts: t.hosts.map((h) => (!rotationDateId || h.rotationDateId === rotationDateId ? { ...h, partyId } : h)),
      };
    })
  );
}

/** Swaps who hosts two dates at one table, as when a host can't take their turn. */
export function swapHostTurns(draft: Draft, key: string, dateA: string, dateB: string): Draft {
  const t = draft.tables.find((x) => x.key === key);
  const a = t?.hosts.find((h) => h.rotationDateId === dateA)?.partyId;
  const b = t?.hosts.find((h) => h.rotationDateId === dateB)?.partyId;
  if (!a || !b || dateA === dateB) return draft;
  return setTableHost(setTableHost(draft, key, b, dateA), key, a, dateB);
}

/** The dates a table sits on: its own when tables change each supper, every date otherwise. */
function tableDates(t: DraftTable, dateIds: readonly string[]): string[] {
  return t.rotationDateId ? [t.rotationDateId] : [...dateIds];
}

/** Whether this table's supper on a date has happened. A supper can move off its date, so the date alone doesn't say. */
function heldAt(t: DraftTable, rotationDateId: string, heldSuppers: ReadonlySet<string>): boolean {
  return t.tableId !== null && heldSuppers.has(supperKey(t.tableId, rotationDateId));
}

/**
 * Free seats at a table: the fewest seats of the hosts of its suppers still
 * to come (all its suppers when `futureDateIds` is not given), or the table
 * size when none has a host yet. A held supper's host no longer limits it.
 */
export function freeSeats(
  t: DraftTable,
  parties: Map<string, ShuffleParty>,
  tableSizeMax: number,
  futureDateIds?: ReadonlySet<string>,
  heldSuppers: ReadonlySet<string> = new Set()
): number {
  const hosts = futureDateIds
    ? t.hosts.filter((h) => futureDateIds.has(h.rotationDateId) && !heldAt(t, h.rotationDateId, heldSuppers))
    : t.hosts;
  return (tableSeats({ ...t, hosts }, parties) ?? tableSizeMax) - partyPeople(t, parties);
}

/**
 * Tables a party could join: with a supper still to come, room for the whole
 * party, and the party not already seated on that table's date.
 */
export function tablesWithRoom(
  draft: Draft,
  party: ShuffleParty,
  parties: Map<string, ShuffleParty>,
  tableSizeMax: number,
  dateIds: readonly string[],
  futureDateIds: ReadonlySet<string>,
  heldSuppers: ReadonlySet<string> = new Set()
): DraftTable[] {
  return draft.tables.filter(
    (t) =>
      tableDates(t, dateIds).some((d) => futureDateIds.has(d) && !heldAt(t, d, heldSuppers)) &&
      freeSeats(t, parties, tableSizeMax, futureDateIds, heldSuppers) >= party.size &&
      !draft.tables.some((o) => o.rotationDateId === t.rotationDateId && o.partyIds.includes(party.id))
  );
}

/** Seats a party at one table and changes no other. */
export function seatParty(draft: Draft, partyId: string, toKey: string): Draft {
  const to = draft.tables.find((t) => t.key === toKey);
  if (!to || draft.tables.some((t) => t.rotationDateId === to.rotationDateId && t.partyIds.includes(partyId))) return draft;
  return withTables(
    draft,
    draft.tables.map((t) => (t.key === toKey ? { ...t, partyIds: [...t.partyIds, partyId] } : t))
  );
}

/**
 * When a host can't host one supper and tables change each supper: spreads
 * that table's guests across the same night's other tables with room and
 * drops the table. Couples go first, then singles; each to the table with
 * the most free seats, then the fewest people they already shared a table
 * with this rotation or before, then the earlier table. The host is left off
 * that night for the leader to seat. When any guest has no table with room,
 * nothing moves: dropping the table would leave that guest without a seat, or
 * the night without a table, and the draft is returned unchanged;
 * `noOtherTable` tells a night with no other table from one without room.
 * A table whose supper that night has happened takes nobody, and gives up
 * nobody: publish refuses a draft without it.
 */
export function moveGuests(
  draft: Draft,
  tableKey: string,
  parties: Map<string, ShuffleParty>,
  tableSizeMax: number,
  pastPairs: [string, string][],
  heldSuppers: ReadonlySet<string> = new Set()
): { draft: Draft; unplaced: string[]; noOtherTable: boolean } {
  const from = draft.tables.find((t) => t.key === tableKey);
  if (!from?.rotationDateId || heldAt(from, from.rotationDateId, heldSuppers)) {
    return { draft, unplaced: [], noOtherTable: false };
  }
  const seen = seenFrom(pastPairs);
  for (const t of draft.tables) {
    if (t.rotationDateId === from.rotationDateId) continue;
    for (let a = 0; a < t.partyIds.length; a++) {
      for (let b = a + 1; b < t.partyIds.length; b++) seen.add(pairKey(t.partyIds[a], t.partyIds[b]));
    }
  }
  const hostIds = new Set(from.hosts.map((h) => h.partyId));
  const guests = from.partyIds.filter((id) => !hostIds.has(id));
  const order = [
    ...guests.filter((id) => parties.get(id)?.size === 2),
    ...guests.filter((id) => parties.get(id)?.size !== 2),
  ];
  let tables = draft.tables.filter((t) => t.key !== tableKey);
  const night = from.rotationDateId;
  const open = (t: DraftTable) => t.rotationDateId === night && !heldAt(t, night, heldSuppers);
  if (!tables.some(open)) return { draft, unplaced: guests, noOtherTable: true };
  const unplaced: string[] = [];
  for (const id of order) {
    const size = parties.get(id)?.size ?? 1;
    const rank = (t: DraftTable) => ({
      free: freeSeats(t, parties, tableSizeMax),
      repeats: t.partyIds.filter((other) => seen.has(pairKey(id, other))).length,
    });
    let best: DraftTable | null = null;
    let bestRank = { free: -Infinity, repeats: Infinity };
    for (const t of tables) {
      if (!open(t)) continue;
      const r = rank(t);
      if (r.free < size) continue;
      if (r.free > bestRank.free || (r.free === bestRank.free && r.repeats < bestRank.repeats)) {
        best = t;
        bestRank = r;
      }
    }
    if (!best) {
      unplaced.push(id);
      continue;
    }
    const target = best.key;
    tables = tables.map((t) => (t.key === target ? { ...t, partyIds: [...t.partyIds, id] } : t));
  }
  if (unplaced.length > 0) return { draft, unplaced, noOtherTable: false };
  return { draft: withTables(draft, tables), unplaced, noOtherTable: false };
}

export interface PublishedTable {
  id: string;
  rotationDateId: string | null;
  position: number;
  partyIds: string[];
  hosts: DraftHost[];
}

/**
 * A draft of the published tables, to change and publish again. A table kept
 * for the whole rotation has a host entry for each date it has a supper on,
 * which `fitDraft` keeps as it is even when that host has gone; a date
 * added after publishing has none, which `fitDraft` fills.
 */
export function draftFromPublished(tables: PublishedTable[], format: SupperFormat, dateIds: string[], seed: number): Draft {
  return {
    version: 1,
    seed,
    tables: [...tables]
      .sort((a, b) => a.position - b.position)
      .map((t) => ({
        key: t.id,
        tableId: t.id,
        rotationDateId: t.rotationDateId,
        partyIds: [...t.partyIds],
        hosts: (format === "new_tables"
          ? [t.rotationDateId ?? ""]
          : dateIds.filter((d) => t.hosts.some((h) => h.rotationDateId === d))
        ).map((d) => ({
          rotationDateId: d,
          partyId: t.hosts.find((h) => h.rotationDateId === d)?.partyId ?? null,
        })),
      })),
  };
}


function isDraftTable(value: unknown): value is DraftTable {
  const t = value as DraftTable | null;
  return (
    typeof t?.key === "string" &&
    (t.tableId === null || typeof t.tableId === "string") &&
    (t.rotationDateId === null || typeof t.rotationDateId === "string") &&
    Array.isArray(t.partyIds) &&
    t.partyIds.every((id) => typeof id === "string") &&
    Array.isArray(t.hosts) &&
    t.hosts.every((h) => typeof h?.rotationDateId === "string" && (h.partyId === null || typeof h.partyId === "string"))
  );
}

/** A stored draft body, or null when it is not one. */
export function parseDraft(body: unknown): Draft | null {
  const d = body as Draft | null;
  if (d?.version !== 1 || typeof d.seed !== "number" || !Array.isArray(d.tables) || !d.tables.every(isDraftTable)) {
    return null;
  }
  return d;
}

/**
 * The host of a table kept for the whole rotation with one host: the one hosting the most
 * dates, ties to the earliest. A published table keeps each date's own host,
 * since one supper may have a stand-in, and gives this host to a date with none.
 */
function oneHost(hosts: (string | null)[], published: boolean): { host: string | null; perDate: boolean } {
  const counts = new Map<string, number>();
  hosts.forEach((id) => id && counts.set(id, (counts.get(id) ?? 0) + 1));
  let host: string | null = null;
  for (const id of hosts) {
    if (id && (host === null || (counts.get(id) ?? 0) > (counts.get(host) ?? 0))) host = id;
  }
  return { host: published ? host : (hosts.find((id) => id !== null) ?? null), perDate: published };
}

/**
 * A saved draft brought up to the rotation as it is now, or null when it was
 * saved under a format with the other table shape. Dates and parties change
 * after a draft is saved, and publish refuses a draft naming a date or party
 * that is gone. Parties no longer signed up leave their tables; a table kept
 * for the whole rotation gets one host entry per current date, and with one
 * host for the whole rotation every date takes that host, except on a
 * published table, where a date with an entry keeps it, empty or not; a
 * date's tables go with the date. A table left with nobody goes, unless a
 * supper at it has happened: that table keeps its history, and the leader
 * seats people for any supper at it still to come.
 */
export function fitDraft(
  draft: Draft,
  format: SupperFormat,
  dateIds: string[],
  partyIds: string[],
  heldSuppers: ReadonlySet<string> = new Set()
): Draft | null {
  const perDate = format === "new_tables";
  if (draft.tables.some((t) => (t.rotationDateId !== null) !== perDate)) return null;
  const dates = new Set(dateIds);
  const parties = new Set(partyIds);
  const tables = draft.tables
    .filter((t) => !perDate || dates.has(t.rotationDateId as string))
    .map((t): DraftTable => {
      const seated = t.partyIds.filter((id) => parties.has(id));
      const hostOn = (d: string) => {
        const partyId = t.hosts.find((h) => h.rotationDateId === d)?.partyId ?? null;
        return partyId && seated.includes(partyId) ? partyId : null;
      };
      const kept = perDate ? [t.rotationDateId as string] : dateIds;
      const tableHost = format === "same_table_one_host" ? oneHost(kept.map(hostOn), t.tableId !== null) : undefined;
      return {
        ...t,
        partyIds: seated,
        hosts: kept.map((d) => ({
          rotationDateId: d,
          // On a published table a date with no entry (one added since)
          // takes the table's host; a date whose host withdrew waits for the
          // leader to pick, across saves, rather than going to anyone else.
          partyId:
            tableHost === undefined
              ? hostOn(d)
              : tableHost.perDate
                ? t.hosts.some((h) => h.rotationDateId === d)
                  ? hostOn(d)
                  : tableHost.host
                : tableHost.host,
        })),
      };
    })
    .filter((t) => t.partyIds.length > 0 || anyHeld(t, dateIds, heldSuppers));
  return { ...draft, tables };
}

function anyHeld(t: DraftTable, dateIds: readonly string[], heldSuppers: ReadonlySet<string>): boolean {
  return tableDates(t, dateIds).some((d) => heldAt(t, d, heldSuppers));
}

/**
 * The draft with any published table it lacks where a supper has happened, as
 * a draft saved before such a table emptied may. Publish refuses a draft
 * without one. A party the draft already seats on that table's dates stays
 * where the draft has them. New tables on a date with a supper held, as a
 * shuffle makes, give way to the published ones: publish would backdate them.
 */
export function withHeldTables(
  draft: Draft,
  fromPublished: Draft,
  dateIds: readonly string[],
  heldSuppers: ReadonlySet<string>
): Draft {
  const heldDates = new Set(
    fromPublished.tables.flatMap((t) => tableDates(t, dateIds).filter((d) => heldAt(t, d, heldSuppers)))
  );
  const replaced = new Set(
    draft.tables
      .filter((t) => t.tableId === null && tableDates(t, dateIds).some((d) => heldDates.has(d)))
      .flatMap((t) => tableDates(t, dateIds))
  );
  const onReplaced = (t: DraftTable) => tableDates(t, dateIds).some((d) => replaced.has(d));
  const kept = draft.tables.filter((t) => !onReplaced(t));
  const missing = fromPublished.tables.filter(
    (t) =>
      t.tableId !== null &&
      !kept.some((o) => o.tableId === t.tableId) &&
      (anyHeld(t, dateIds, heldSuppers) || onReplaced(t))
  );
  if (missing.length === 0) return draft;
  const restored = missing.map((t): DraftTable => {
    const dates = new Set(tableDates(t, dateIds));
    const seated = new Set(
      kept.filter((o) => tableDates(o, dateIds).some((d) => dates.has(d))).flatMap((o) => o.partyIds)
    );
    const partyIds = t.partyIds.filter((id) => !seated.has(id));
    const keepHost = (h: DraftHost) => !h.partyId || partyIds.includes(h.partyId) || heldAt(t, h.rotationDateId, heldSuppers);
    return { ...t, partyIds, hosts: t.hosts.map((h) => (keepHost(h) ? h : { ...h, partyId: null })) };
  });
  return { ...draft, tables: [...kept, ...restored] };
}
