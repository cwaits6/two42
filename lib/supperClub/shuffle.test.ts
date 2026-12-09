import { describe, expect, it } from "vitest";
import { pastPairsFromHistory } from "./history";
import {
  blocksPublish,
  supperKey,
  draftFromPublished,
  draftWarnings,
  fitDraft,
  freeSeats,
  hostsNeeded,
  moveGuests,
  moveParty,
  pairKey,
  parseDraft,
  parseMoveChoice,
  partyPeople,
  seatParty,
  setTableHost,
  shuffle,
  swapHostTurns,
  swapParties,
  tableSeats,
  tablesWithRoom,
  tooFewHosts,
  withHeldTables,
  type Draft,
  type ShuffleInput,
  type ShuffleParty,
} from "./shuffle";

function party(id: string, size: 1 | 2, host?: { seats: number; preferredDateId?: string; unavailable?: string[] }): ShuffleParty {
  return {
    id,
    size,
    canHost: Boolean(host),
    seats: host?.seats ?? null,
    preferredDateId: host?.preferredDateId ?? null,
    unavailableDateIds: host?.unavailable ?? [],
  };
}

const DATES = ["d1", "d2", "d3", "d4", "d5"];

function input(parties: ShuffleParty[], over: Partial<ShuffleInput> = {}): ShuffleInput {
  return {
    format: "same_table_one_host",
    parties,
    dateIds: DATES,
    tableSize: { min: 6, max: 8 },
    allowBackToBack: false,
    pastPairs: [],
    seed: 42,
    ...over,
  };
}

/** 7 couples, 3 of them hosting with room for 8, and 3 singles. */
function sevenCouplesThreeSingles(): ShuffleParty[] {
  return [
    party("h1", 2, { seats: 8 }),
    party("h2", 2, { seats: 8 }),
    party("h3", 2, { seats: 8 }),
    party("c4", 2),
    party("c5", 2),
    party("c6", 2),
    party("c7", 2),
    party("s1", 1),
    party("s2", 1),
    party("s3", 1),
  ];
}

function byId(parties: ShuffleParty[]) {
  return new Map(parties.map((p) => [p.id, p]));
}

function seatedOnce(draft: Draft, parties: ShuffleParty[]) {
  const seen = draft.tables.flatMap((t) => t.partyIds);
  expect([...seen].sort()).toEqual(parties.map((p) => p.id).sort());
}

describe("shuffle, same table with one host", () => {
  it("seats 7 couples and 3 singles with 3 hosts at three tables of 5 to 6, no couple split, none over seats", () => {
    const parties = sevenCouplesThreeSingles();
    for (const seed of [1, 2, 3, 42, 1000]) {
      const draft = shuffle(input(parties, { seed }));
      expect(draft.tables).toHaveLength(3);
      seatedOnce(draft, parties);
      const sizes = draft.tables.map((t) => partyPeople(t, byId(parties))).sort();
      expect(sizes).toEqual([5, 6, 6]);
      const warnings = draftWarnings(draft, input(parties));
      expect(Object.values(warnings.tables).every((w) => !w.overSeats && !w.noHost)).toBe(true);
    }
  });

  it("gives each table one host for every supper, within that host's seats", () => {
    const parties = sevenCouplesThreeSingles();
    const draft = shuffle(input(parties));
    for (const t of draft.tables) {
      const host = t.hosts[0].partyId;
      expect(host).toMatch(/^h/);
      expect(t.partyIds).toContain(host);
      expect(t.hosts.map((h) => h.rotationDateId)).toEqual(DATES);
      expect(t.hosts.every((h) => h.partyId === host)).toBe(true);
      expect(partyPeople(t, byId(parties))).toBeLessThanOrEqual(8);
    }
  });

  it("keeps a table within a smaller host's seats", () => {
    const parties = [party("h1", 2, { seats: 4 }), party("h2", 2, { seats: 10 }), ...["a", "b", "c", "d"].map((id) => party(id, 2))];
    const draft = shuffle(input(parties, { tableSize: { min: 6, max: 8 } }));
    const small = draft.tables.find((t) => t.hosts[0].partyId === "h1")!;
    expect(partyPeople(small, byId(parties))).toBeLessThanOrEqual(4);
  });

  it("seats hosts beyond the tables needed as guests", () => {
    const parties = [
      party("h1", 2, { seats: 8 }),
      party("h2", 2, { seats: 8 }),
      party("h3", 2, { seats: 6 }),
      party("c1", 2),
      party("c2", 2),
      party("s1", 1),
    ];
    const draft = shuffle(input(parties));
    expect(draft.tables).toHaveLength(2);
    seatedOnce(draft, parties);
    const hosts = draft.tables.map((t) => t.hosts[0].partyId);
    expect(hosts).not.toContain("h3");
  });

  it("gives a different draft when shuffled again", () => {
    const parties = sevenCouplesThreeSingles();
    const a = shuffle(input(parties, { seed: 1 }));
    const b = shuffle(input(parties, { seed: 2 }));
    expect(a.tables.map((t) => t.partyIds)).not.toEqual(b.tables.map((t) => t.partyIds));
    expect(shuffle(input(parties, { seed: 1 }))).toEqual(a);
  });

  it("does not leave a single as the only one-person party at a table when it can be avoided", () => {
    const parties = [
      party("h1", 2, { seats: 8 }),
      party("h2", 2, { seats: 8 }),
      party("c1", 2),
      party("c2", 2),
      party("s1", 1),
      party("s2", 1),
    ];
    for (const seed of [1, 2, 3, 4, 5]) {
      const draft = shuffle(input(parties, { seed }));
      for (const t of draft.tables) {
        const singles = t.partyIds.filter((id) => id.startsWith("s")).length;
        expect(singles).not.toBe(1);
      }
    }
  });

  it("keeps parties who shared a table before apart where it can", () => {
    const parties = [
      party("h1", 2, { seats: 8 }),
      party("h2", 2, { seats: 8 }),
      party("c1", 2),
      party("c2", 2),
    ];
    const draft = shuffle(input(parties, { tableSize: { min: 4, max: 4 }, pastPairs: [["c1", "c2"], ["h1", "c1"]] }));
    const t1 = draft.tables.find((t) => t.partyIds.includes("c1"))!;
    expect(t1.partyIds).not.toContain("c2");
    expect(t1.partyIds).not.toContain("h1");
  });
});

describe("shuffle, same table with hosts taking turns", () => {
  const parties = [
    party("h1", 2, { seats: 8, preferredDateId: "d3" }),
    party("h2", 2, { seats: 8 }),
    party("h3", 1, { seats: 7 }),
    party("h4", 2, { seats: 8 }),
    party("h5", 2, { seats: 8 }),
    party("c1", 2),
    party("c2", 2),
    party("s1", 1),
    party("s2", 1),
  ];

  it("covers every supper, and nobody hosts twice before everyone at the table has hosted", () => {
    for (const seed of [1, 7, 42]) {
      const draft = shuffle(input(parties, { format: "same_table_rotating", seed }));
      expect(draft.tables).toHaveLength(2);
      seatedOnce(draft, parties);
      for (const t of draft.tables) {
        const hostIds = t.partyIds.filter((id) => id.startsWith("h"));
        expect(hostIds.length).toBeGreaterThanOrEqual(1);
        expect(t.hosts.map((h) => h.rotationDateId)).toEqual(DATES);
        const turns = new Map(hostIds.map((id) => [id, 0]));
        for (const h of t.hosts) {
          expect(h.partyId).not.toBeNull();
          expect(hostIds).toContain(h.partyId);
          turns.set(h.partyId!, turns.get(h.partyId!)! + 1);
          const counts = [...turns.values()];
          expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("keeps each table within its smallest host's seats", () => {
    const draft = shuffle(input(parties, { format: "same_table_rotating" }));
    const warnings = draftWarnings(draft, input(parties, { format: "same_table_rotating" }));
    expect(Object.values(warnings.tables).some((w) => w.overSeats)).toBe(false);
  });

  it("adds tables when a small host would take a turn at a table too big for them", () => {
    const hosts = [party("h1", 2, { seats: 6 }), party("h2", 2, { seats: 2 }), party("h3", 2, { seats: 2 })];
    for (const seed of [1, 7, 42]) {
      const over = { format: "same_table_rotating" as const, dateIds: ["d1", "d2", "d3"], seed };
      const draft = shuffle(input(hosts, over));
      seatedOnce(draft, hosts);
      expect(Object.values(draftWarnings(draft, input(hosts, over)).tables).some((w) => w.overSeats)).toBe(false);
    }
  });

  it("gives a host the turn they asked for when it is theirs to take", () => {
    const two = [party("h1", 2, { seats: 8, preferredDateId: "d2" }), party("h2", 2, { seats: 8, preferredDateId: "d1" }), party("c1", 2)];
    const draft = shuffle(input(two, { format: "same_table_rotating", dateIds: ["d1", "d2"] }));
    expect(draft.tables).toHaveLength(1);
    expect(draft.tables[0].hosts).toEqual([
      { rotationDateId: "d1", partyId: "h2" },
      { rotationDateId: "d2", partyId: "h1" },
    ]);
  });
});

describe("shuffle, new tables each supper", () => {
  const parties = [
    party("h1", 2, { seats: 8 }),
    party("h2", 2, { seats: 8, unavailable: ["d2"] }),
    party("h3", 2, { seats: 8 }),
    party("h4", 2, { seats: 8 }),
    party("c1", 2),
    party("c2", 2),
    party("c3", 2),
    party("s1", 1),
    party("s2", 1),
  ];
  const base = (over: Partial<ShuffleInput> = {}) => input(parties, { format: "new_tables", ...over });

  it("seats everyone once at each supper, with that supper's hosts", () => {
    const draft = shuffle(base());
    for (const d of DATES) {
      const tables = draft.tables.filter((t) => t.rotationDateId === d);
      expect(tables).toHaveLength(2);
      expect(tables.flatMap((t) => t.partyIds).sort()).toEqual(parties.map((p) => p.id).sort());
      for (const t of tables) {
        expect(t.hosts).toHaveLength(1);
        expect(t.hosts[0].rotationDateId).toBe(d);
        expect(t.partyIds).toContain(t.hosts[0].partyId);
      }
    }
  });

  it("respects dates a host can't host and has nobody host two in a row", () => {
    const draft = shuffle(base());
    const hostsOn = (d: string) => draft.tables.filter((t) => t.rotationDateId === d).map((t) => t.hosts[0].partyId);
    expect(hostsOn("d2")).not.toContain("h2");
    for (let i = 1; i < DATES.length; i++) {
      const before = new Set(hostsOn(DATES[i - 1]));
      expect(hostsOn(DATES[i]).some((h) => before.has(h))).toBe(false);
    }
    const warnings = draftWarnings(draft, base());
    expect(Object.values(warnings.tables).every((w) => w.backToBack.length === 0)).toBe(true);
  });

  it("spreads hosting across the rotation", () => {
    const draft = shuffle(base({ dateIds: ["d1", "d2", "d3", "d4"] }));
    const counts = new Map<string, number>();
    draft.tables.forEach((t) => counts.set(t.hosts[0].partyId!, (counts.get(t.hosts[0].partyId!) ?? 0) + 1));
    expect([...counts.values()]).toEqual([2, 2, 2, 2]);
  });

  it("lets a host host two in a row when the leader allows it", () => {
    const few = [party("h1", 2, { seats: 8 }), party("c1", 2), party("c2", 2)];
    const draft = shuffle(input(few, { format: "new_tables", allowBackToBack: true, dateIds: ["d1", "d2"] }));
    expect(draft.tables.map((t) => t.hosts[0].partyId)).toEqual(["h1", "h1"]);
    expect(Object.values(draftWarnings(draft, input(few, { format: "new_tables", allowBackToBack: true, dateIds: ["d1", "d2"] })).tables)
      .every((w) => w.backToBack.length === 0)).toBe(true);
  });

  it("warns when too few hosts forces someone to host two in a row", () => {
    const few = [party("h1", 2, { seats: 8 }), party("c1", 2), party("c2", 2)];
    const two = input(few, { format: "new_tables", dateIds: ["d1", "d2"] });
    const draft = shuffle(two);
    expect(draftWarnings(draft, two).tables[draft.tables[1].key].backToBack).toEqual(["h1"]);
  });

  it("orders hosts so nobody hosts two in a row when another order allows it", () => {
    // Taking hosts date by date gives d1 B, d2 A, d3 C, and leaves only C for d4.
    const hosts = [
      party("A", 1, { seats: 8, unavailable: ["d3", "d4"] }),
      party("B", 1, { seats: 8, unavailable: ["d2", "d4"] }),
      party("C", 1, { seats: 8, unavailable: ["d1"] }),
      party("g", 1),
    ];
    for (let seed = 1; seed <= 30; seed++) {
      const settings = input(hosts, { format: "new_tables", dateIds: ["d1", "d2", "d3", "d4"], seed });
      const draft = shuffle(settings);
      expect(draft.tables.map((t) => t.hosts[0].partyId)).toEqual(["B", "A", "B", "C"]);
      expect(Object.values(draftWarnings(draft, settings).tables).every((w) => w.backToBack.length === 0)).toBe(true);
      for (const d of ["d1", "d2", "d3", "d4"]) {
        expect(draft.tables.filter((t) => t.rotationDateId === d).flatMap((t) => t.partyIds).sort()).toEqual(["A", "B", "C", "g"]);
      }
    }
  });

  it("still hosts every supper when only two in a row can", () => {
    const few = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8, unavailable: ["d2"] }), party("c1", 2)];
    const settings = input(few, { format: "new_tables", dateIds: ["d1", "d2", "d3"] });
    const draft = shuffle(settings);
    expect(draft.tables.map((t) => t.hosts[0].partyId)).toEqual(["h2", "h1", "h2"]);
    const forced = input(few, { format: "new_tables", dateIds: ["d1", "d2"], seed: 7 });
    const both = shuffle({ ...forced, parties: [few[0], few[2]] });
    expect(both.tables.every((t) => t.hosts[0].partyId === "h1")).toBe(true);
  });

  it("keeps people apart who already ate together this rotation where it can", () => {
    const draft = shuffle(base());
    const pairs = new Map<string, number>();
    draft.tables.forEach((t) => {
      for (let a = 0; a < t.partyIds.length; a++) {
        for (let b = a + 1; b < t.partyIds.length; b++) {
          const k = pairKey(t.partyIds[a], t.partyIds[b]);
          pairs.set(k, (pairs.get(k) ?? 0) + 1);
        }
      }
    });
    // Two tables of about half the parties over five suppers: some pairs
    // must meet again, but none every time. The two singles are the
    // exception: keeping a single from being the only one at a table comes
    // first.
    pairs.delete(pairKey("s1", "s2"));
    expect(Math.max(...pairs.values())).toBeLessThan(DATES.length);
  });
});

describe("draft warnings and manual changes", () => {
  const parties = sevenCouplesThreeSingles();
  const settings = input(parties);
  const draft = shuffle(settings);
  const [a, b] = draft.tables;

  it("warns that a table is over seats after a move, and clears it when moved back", () => {
    const guest = b.partyIds.find((id) => id !== b.hosts[0].partyId && id.startsWith("c"))!;
    const moved = moveParty(moveParty(draft, b.key, guest, a.key), b.key, b.partyIds.find((id) => id !== guest && id !== b.hosts[0].partyId)!, a.key);
    expect(draftWarnings(moved, settings).tables[a.key].overSeats).toBe(partyPeople(moved.tables[0], byId(parties)) > 8);
    const once = moveParty(draft, b.key, guest, a.key);
    const back = moveParty(once, a.key, guest, b.key);
    expect(draftWarnings(back, settings).tables[a.key].overSeats).toBe(false);
  });

  it("warns of a table with no host when its host moves away, until a new host is set", () => {
    const host = a.hosts[0].partyId!;
    const moved = moveParty(draft, a.key, host, b.key);
    expect(draftWarnings(moved, settings).tables[a.key].noHost).toBe(true);
    const guestHost = moved.tables[0].partyIds[0];
    const fixed = setTableHost(moved, a.key, guestHost);
    expect(fixed.tables[0].hosts.every((h) => h.partyId === guestHost)).toBe(true);
    expect(draftWarnings(fixed, settings).tables[a.key].noHost).toBe(false);
  });

  it("keeps an empty held table when a party moves between other tables", () => {
    const empty = { ...a, key: "held", tableId: "past", partyIds: [], hosts: [] };
    const withHeld: Draft = { ...draft, tables: [...draft.tables, empty] };
    const guest = b.partyIds.find((id) => id !== b.hosts[0].partyId)!;
    expect(moveParty(withHeld, b.key, guest, a.key).tables.some((t) => t.key === "held")).toBe(true);
  });

  it("asks for no host at a supper already held, which keeps the host it had", () => {
    const rotating = input(parties, { format: "same_table_rotating" });
    const published: Draft = {
      ...draft,
      tables: draft.tables.map((t, i) => ({
        ...t,
        tableId: `table-${i}`,
        hosts: t.hosts.map((h) => (h.rotationDateId === "d1" ? { ...h, partyId: null } : h)),
      })),
    };
    expect(blocksPublish(draftWarnings(published, rotating))).toBe(true);
    const held = new Set(published.tables.map((t) => supperKey(t.tableId!, "d1")));
    expect(blocksPublish(draftWarnings(published, rotating, held))).toBe(false);
  });

  it("drops a table its last party moves away from", () => {
    const one: Draft = {
      version: 1,
      seed: 1,
      tables: [
        { key: "x", tableId: null, rotationDateId: null, partyIds: ["s1"], hosts: [{ rotationDateId: "d1", partyId: null }] },
        { key: "y", tableId: null, rotationDateId: null, partyIds: ["h1"], hosts: [{ rotationDateId: "d1", partyId: "h1" }] },
      ],
    };
    const moved = moveParty(one, "x", "s1", "y");
    expect(moved.tables.map((t) => t.key)).toEqual(["y"]);
    expect(moved.tables[0].partyIds).toEqual(["h1", "s1"]);
  });

  it("swaps two hosts, hosting included", () => {
    const hostA = a.hosts[0].partyId!;
    const hostB = b.hosts[0].partyId!;
    const swapped = swapParties(draft, a.key, hostA, b.key, hostB, byId(parties));
    expect(swapped.tables[0].partyIds).toContain(hostB);
    expect(swapped.tables[1].partyIds).toContain(hostA);
    expect(swapped.tables[0].hosts.every((h) => h.partyId === hostB)).toBe(true);
    expect(swapped.tables[1].hosts.every((h) => h.partyId === hostA)).toBe(true);
  });

  it("leaves a supper with no host when a host swaps with a party who didn't offer to host", () => {
    const hostA = a.hosts[0].partyId!;
    const guestB = b.partyIds.find((id) => !byId(parties).get(id)?.canHost)!;
    const swapped = swapParties(draft, a.key, hostA, b.key, guestB, byId(parties));
    expect(swapped.tables[0].partyIds).toContain(guestB);
    expect(swapped.tables[0].hosts.every((h) => h.partyId === null)).toBe(true);
    expect(swapped.tables[1].hosts.some((h) => h.partyId === hostA)).toBe(false);
    const warnings = draftWarnings(swapped, settings);
    expect(warnings.tables[a.key].noHost).toBe(true);
    expect(blocksPublish(warnings)).toBe(true);
  });

  it("leaves a supper with no host when the party swapped in can't host that date", () => {
    const away = parties.map((p) => (p.id === b.hosts[0].partyId ? { ...p, unavailableDateIds: ["d2"] } : p));
    const hostA = a.hosts[0].partyId!;
    const hostB = b.hosts[0].partyId!;
    const swapped = swapParties(draft, a.key, hostA, b.key, hostB, byId(away));
    expect(swapped.tables[0].hosts.map((h) => h.partyId)).toEqual(DATES.map((d) => (d === "d2" ? null : hostB)));
  });

  it("warns of a repeat pairing", () => {
    const [p, q] = a.partyIds;
    const warned = draftWarnings(draft, { ...settings, pastPairs: [[p, q]] });
    expect(warned.tables[a.key].repeatPairs).toEqual([[p, q]]);
  });

  it("warns of too few hosts", () => {
    expect(tooFewHosts("same_table_one_host", parties, DATES, 8)).toBe(false);
    expect(tooFewHosts("same_table_one_host", parties, DATES, 5)).toBe(true);
    expect(hostsNeeded(17, 8)).toBe(3);
    const newTables = [party("h1", 2, { seats: 8, unavailable: ["d2"] }), party("h2", 2, { seats: 8 }), party("c1", 2), party("c2", 2), party("c3", 2)];
    expect(tooFewHosts("new_tables", newTables, ["d1"], 8)).toBe(false);
    expect(tooFewHosts("new_tables", newTables, ["d1", "d2"], 8)).toBe(true);
  });

  it("rebuilds a draft from published tables, with no entry for a date added since", () => {
    const rebuilt = draftFromPublished(
      [
        { id: "T2", rotationDateId: null, position: 2, partyIds: ["h2", "c4"], hosts: [{ rotationDateId: "d1", partyId: "h2" }] },
        { id: "T1", rotationDateId: null, position: 1, partyIds: ["h1", "c5"], hosts: [{ rotationDateId: "d1", partyId: "h1" }] },
      ],
      "same_table_one_host",
      ["d1", "d2"],
      9
    );
    expect(rebuilt.tables.map((t) => t.tableId)).toEqual(["T1", "T2"]);
    expect(rebuilt.tables[0].hosts).toEqual([{ rotationDateId: "d1", partyId: "h1" }]);
    const warnings = draftWarnings(rebuilt, input(parties, { dateIds: ["d1", "d2"] }));
    expect(warnings.tables.T1.noHost).toBe(true);
    const fitted = fitDraft(rebuilt, "same_table_one_host", ["d1", "d2"], ["h1", "c5", "h2", "c4"])!;
    expect(fitted.tables[0].hosts).toEqual([
      { rotationDateId: "d1", partyId: "h1" },
      { rotationDateId: "d2", partyId: "h1" },
    ]);
  });
});

describe("a saved draft after the rotation changed", () => {
  const table = (key: string, partyIds: string[], hosts: [string, string | null][], rotationDateId: string | null = null) => ({
    key,
    tableId: null,
    rotationDateId,
    partyIds,
    hosts: hosts.map(([d, partyId]) => ({ rotationDateId: d, partyId })),
  });
  const saved = (tables: Draft["tables"]): Draft => ({ version: 1, seed: 3, tables });

  it("gives a date added since the save the table's one host, and drops a deleted date", () => {
    const fitted = fitDraft(
      saved([table("a", ["h1", "c4"], [["d1", "h1"], ["d2", "h1"]])]),
      "same_table_one_host",
      ["d2", "d3"],
      ["h1", "c4"]
    )!;
    expect(fitted.tables[0].hosts).toEqual([
      { rotationDateId: "d2", partyId: "h1" },
      { rotationDateId: "d3", partyId: "h1" },
    ]);
  });

  it("leaves a new date unhosted when hosts take turns, and warns until one is picked", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 })];
    const fitted = fitDraft(
      saved([table("a", ["h1", "h2"], [["d1", "h1"], ["d2", "h2"]])]),
      "same_table_rotating",
      ["d1", "d2", "d3"],
      ["h1", "h2"]
    )!;
    expect(fitted.tables[0].hosts.map((h) => h.partyId)).toEqual(["h1", "h2", null]);
    const warnings = draftWarnings(fitted, input(parties, { format: "same_table_rotating", dateIds: ["d1", "d2", "d3"] }));
    expect(blocksPublish(warnings)).toBe(true);
  });

  it("takes a party no longer signed up off its table, and its hosting with it", () => {
    const fitted = fitDraft(
      saved([table("a", ["h1", "c4"], [["d1", "h1"]]), table("b", ["gone"], [["d1", "gone"]])]),
      "same_table_one_host",
      ["d1"],
      ["c4"]
    )!;
    expect(fitted.tables).toEqual([table("a", ["c4"], [["d1", null]])]);
  });

  it("drops a deleted date's tables and warns of a new date with none when tables change each supper", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("c4", 2)];
    const fitted = fitDraft(
      saved([table("a", ["h1", "c4"], [["d1", "h1"]], "d1"), table("b", ["h1", "c4"], [["d2", "h1"]], "d2")]),
      "new_tables",
      ["d2", "d3"],
      ["h1", "c4"]
    )!;
    expect(fitted.tables.map((t) => t.key)).toEqual(["b"]);
    const warnings = draftWarnings(fitted, input(parties, { format: "new_tables", allowBackToBack: true, dateIds: ["d2", "d3"] }));
    expect(warnings.datesWithoutTables).toEqual(["d3"]);
    expect(blocksPublish(warnings)).toBe(true);
  });

  it("hosts a date added after publishing with the table's one host, so the tables can be published again", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("c5", 2)];
    const published = draftFromPublished(
      [{ id: "T1", rotationDateId: null, position: 1, partyIds: ["h1", "c5"], hosts: [{ rotationDateId: "d1", partyId: "h1" }] }],
      "same_table_one_host",
      ["d1", "d2"],
      0
    );
    const fitted = fitDraft(published, "same_table_one_host", ["d1", "d2"], ["h1", "c5"])!;
    expect(fitted.tables[0].hosts).toEqual([
      { rotationDateId: "d1", partyId: "h1" },
      { rotationDateId: "d2", partyId: "h1" },
    ]);
    expect(blocksPublish(draftWarnings(fitted, input(parties, { dateIds: ["d1", "d2"] })))).toBe(false);
  });

  it("gives every date the first host when the format changes to one host for the whole rotation", () => {
    const fitted = fitDraft(
      saved([table("a", ["h1", "h2"], [["d1", "h1"], ["d2", "h2"]])]),
      "same_table_one_host",
      ["d1", "d2"],
      ["h1", "h2"]
    )!;
    expect(fitted.tables[0].hosts.map((h) => h.partyId)).toEqual(["h1", "h1"]);
  });

  it("drops a draft saved with the other table shape when the format changed", () => {
    const perDate = saved([table("a", ["h1", "c4"], [["d1", "h1"]], "d1"), table("b", ["h1", "c4"], [["d2", "h1"]], "d2")]);
    expect(fitDraft(perDate, "same_table_one_host", ["d1", "d2"], ["h1", "c4"])).toBeNull();
    const allRotation = saved([table("a", ["h1", "c4"], [["d1", "h1"]])]);
    expect(fitDraft(allRotation, "new_tables", ["d1"], ["h1", "c4"])).toBeNull();
  });

  it("reads back a draft it wrote and nothing else", () => {
    const draft = shuffle(input(sevenCouplesThreeSingles()));
    expect(parseDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
    expect(parseDraft({})).toBeNull();
    expect(parseDraft({ version: 1, seed: 1, tables: [{ key: "a", partyIds: "h1" }] })).toBeNull();
  });
});

describe("shuffle, hosts whose seats add up but don't fit whole parties", () => {
  // Five couples, tables of up to 6, hosts with 5, 5 and 4 seats: two hosts
  // have 10 seats between them, but a five-seat table takes only two couples.
  const fiveCouples = () => [
    party("h1", 2, { seats: 5 }),
    party("h2", 2, { seats: 5 }),
    party("h3", 2, { seats: 4 }),
    party("c4", 2),
    party("c5", 2),
  ];
  const byId = new Map(fiveCouples().map((p) => [p.id, p]));

  it("adds a host so no table has more people than its host's seats", () => {
    for (const seed of [1, 2, 3, 42, 99]) {
      const draft = shuffle(input(fiveCouples(), { tableSize: { min: 4, max: 6 }, seed }));
      expect(draft.tables).toHaveLength(3);
      for (const t of draft.tables) {
        const host = byId.get(t.hosts[0].partyId!)!;
        expect(partyPeople(t, byId)).toBeLessThanOrEqual(host.seats!);
      }
    }
  });

  it("adds a host at a supper when tables change each supper", () => {
    // Any two of these hosts have the 10 seats between them.
    const parties = fiveCouples().map((p) => (p.canHost ? { ...p, seats: 5 } : p));
    const seats = new Map(parties.map((p) => [p.id, p]));
    for (const seed of [1, 2, 3, 42, 99]) {
      const draft = shuffle(
        input(parties, { format: "new_tables", dateIds: ["d1"], tableSize: { min: 4, max: 6 }, allowBackToBack: true, seed })
      );
      expect(draft.tables).toHaveLength(3);
      for (const t of draft.tables) {
        const host = seats.get(t.hosts[0].partyId!)!;
        expect(partyPeople(t, seats)).toBeLessThanOrEqual(host.seats!);
      }
    }
  });
});

describe("when plans change after publishing", () => {
  const published = (tables: { id: string; date?: string; partyIds: string[]; hosts: [string, string | null][] }[]) =>
    tables.map((t, i) => ({
      id: t.id,
      rotationDateId: t.date ?? null,
      position: i + 1,
      partyIds: t.partyIds,
      hosts: t.hosts.map(([rotationDateId, partyId]) => ({ rotationDateId, partyId })),
    }));

  it("moves a cancelled table's guests to that night's other tables with room, and leaves the other nights alone", () => {
    const parties = [
      party("h1", 2, { seats: 8 }),
      party("h2", 2, { seats: 8 }),
      party("h3", 2, { seats: 8 }),
      party("c1", 2),
      party("c2", 2),
      party("s1", 1),
    ];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A1", date: "d1", partyIds: ["h1", "c1"], hosts: [["d1", "h1"]] },
        { id: "B1", date: "d1", partyIds: ["h2", "c2", "s1"], hosts: [["d1", "h2"]] },
        { id: "A2", date: "d2", partyIds: ["h1", "c2"], hosts: [["d2", "h1"]] },
        { id: "B2", date: "d2", partyIds: ["h2", "c1", "s1"], hosts: [["d2", "h2"]] },
        { id: "C2", date: "d2", partyIds: ["h3"], hosts: [["d2", "h3"]] },
      ]),
      "new_tables",
      ["d1", "d2"],
      0
    );
    const { draft: moved, unplaced } = moveGuests(draft, "B2", byId, 8, []);
    expect(unplaced).toEqual([]);
    expect(moved.tables.map((t) => t.key)).toEqual(["A1", "B1", "A2", "C2"]);
    expect(moved.tables.filter((t) => t.rotationDateId === "d1")).toEqual(draft.tables.filter((t) => t.rotationDateId === "d1"));
    const d2 = moved.tables.filter((t) => t.rotationDateId === "d2");
    expect(d2.flatMap((t) => t.partyIds).sort()).toEqual(["c1", "c2", "h1", "h3", "s1"]);
    // c1 shared table A1 with h1 on d1, so it goes to h3's table, which also has the most room.
    expect(d2.find((t) => t.key === "C2")!.partyIds).toContain("c1");
    const settings = input(parties, { format: "new_tables", dateIds: ["d1", "d2"], allowBackToBack: true });
    expect(blocksPublish(draftWarnings(moved, settings))).toBe(false);
    expect(Object.values(draftWarnings(moved, settings).tables).some((w) => w.overSeats)).toBe(false);
  });

  it("keeps a couple together and gives it the table with more room", () => {
    const parties = [party("h1", 2, { seats: 6 }), party("h2", 2, { seats: 8 }), party("h3", 2, { seats: 6 }), party("c1", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["h1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2"], hosts: [["d1", "h2"]] },
        { id: "C", date: "d1", partyIds: ["h3", "c1"], hosts: [["d1", "h3"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const { draft: moved } = moveGuests(draft, "C", byId, 8, []);
    expect(moved.tables.find((t) => t.key === "B")!.partyIds).toEqual(["h2", "c1"]);
    expect(moved.tables.find((t) => t.key === "A")!.partyIds).toEqual(["h1"]);
  });

  it("leaves the host off that night", () => {
    const parties = [party("h1", 2, { seats: 6 }), party("h2", 2, { seats: 6 }), party("s1", 1)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["h1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2", "s1"], hosts: [["d1", "h2"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const { draft: moved, unplaced } = moveGuests(draft, "B", byId, 8, []);
    expect(unplaced).toEqual([]);
    expect(moved.tables).toEqual([{ ...draft.tables[0], partyIds: ["h1", "s1"] }]);
  });

  it("moves nobody when a guest has no table with room", () => {
    const parties = [party("h1", 2, { seats: 3 }), party("h2", 2, { seats: 6 }), party("c1", 2), party("s1", 1)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["h1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2", "c1", "s1"], hosts: [["d1", "h2"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const { draft: moved, unplaced, noOtherTable } = moveGuests(draft, "B", byId, 8, []);
    expect(unplaced).toEqual(["c1"]);
    expect(noOtherTable).toBe(false);
    expect(moved).toBe(draft);
  });

  it("moves nobody when the cancelled table is the only one that night", () => {
    const parties = [party("h1", 2, { seats: 6 }), party("c1", 2), party("s1", 1)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([{ id: "A", date: "d1", partyIds: ["h1", "c1", "s1"], hosts: [["d1", "h1"]] }]),
      "new_tables",
      ["d1"],
      0
    );
    const { draft: moved, unplaced, noOtherTable } = moveGuests(draft, "A", byId, 8, []);
    expect(unplaced).toEqual(["c1", "s1"]);
    expect(noOtherTable).toBe(true);
    expect(moved).toBe(draft);
  });

  it("seats a waiting party at a table with room and changes no other table", () => {
    const parties = [party("h1", 2, { seats: 6 }), party("h2", 2, { seats: 4 }), party("c1", 2), party("c2", 2), party("w", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", partyIds: ["h1", "c1"], hosts: [["d1", "h1"], ["d2", "h1"]] },
        { id: "B", partyIds: ["h2", "c2"], hosts: [["d1", "h2"], ["d2", "h2"]] },
      ]),
      "same_table_one_host",
      ["d1", "d2"],
      0
    );
    const room = tablesWithRoom(draft, byId.get("w")!, byId, 8, ["d1", "d2"], new Set(["d2"]));
    expect(room.map((t) => t.key)).toEqual(["A"]);
    const seated = seatParty(draft, "w", "A");
    expect(seated.tables[0].partyIds).toEqual(["h1", "c1", "w"]);
    expect(seated.tables[1]).toEqual(draft.tables[1]);
    expect(seatParty(seated, "w", "B")).toEqual(seated);
    expect(tablesWithRoom(draft, byId.get("w")!, byId, 8, ["d1", "d2"], new Set())).toEqual([]);
  });

  it("keeps a one-supper stand-in on a published one-host table, and the table's host on the other dates", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("c1", 2)];
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2", "c1"], hosts: [["d1", "h1"], ["d2", "h1"], ["d3", "h1"]] }]),
      "same_table_one_host",
      ["d1", "d2", "d3", "d4"],
      0
    );
    const standIn = setTableHost(draft, "A", "h2", "d2");
    const fitted = fitDraft(standIn, "same_table_one_host", ["d1", "d2", "d3", "d4"], ["h1", "h2", "c1"])!;
    expect(fitted.tables[0].hosts.map((h) => h.partyId)).toEqual(["h1", "h2", "h1", "h1"]);
    expect(blocksPublish(draftWarnings(fitted, input(parties, { dateIds: ["d1", "d2", "d3", "d4"] })))).toBe(false);
  });

  it("leaves a one-host table whose host withdrew with no host until a new one is picked", () => {
    const parties = [party("h2", 2, { seats: 8 }), party("c1", 2)];
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2", "c1"], hosts: [["d1", "h1"], ["d2", "h1"]] }]),
      "same_table_one_host",
      ["d1", "d2"],
      0
    );
    const fitted = fitDraft(draft, "same_table_one_host", ["d1", "d2"], ["h2", "c1"])!;
    expect(fitted.tables[0].hosts.map((h) => h.partyId)).toEqual([null, null]);
    const settings = input(parties, { dateIds: ["d1", "d2"] });
    expect(blocksPublish(draftWarnings(fitted, settings, new Set([supperKey("A", "d1")])))).toBe(true);
    const picked = setTableHost(fitted, "A", "h2");
    expect(blocksPublish(draftWarnings(picked, settings, new Set([supperKey("A", "d1")])))).toBe(false);
  });

  it("leaves the dates of a one-host table's withdrawn host open, not given to a one-supper stand-in", () => {
    const parties = [party("h2", 2, { seats: 8 }), party("c1", 2)];
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2", "c1"], hosts: [["d1", "h1"], ["d2", "h2"], ["d3", "h1"]] }]),
      "same_table_one_host",
      ["d1", "d2", "d3"],
      0
    );
    const fitted = fitDraft(draft, "same_table_one_host", ["d1", "d2", "d3"], ["h2", "c1"])!;
    expect(fitted.tables[0].hosts.map((h) => h.partyId)).toEqual([null, "h2", null]);
    expect(blocksPublish(draftWarnings(fitted, input(parties, { dateIds: ["d1", "d2", "d3"] })))).toBe(true);
  });

  it("counts a table's free seats from the hosts of its suppers still to come", () => {
    // h1 (4 seats) hosted the held first supper; h2 (8 seats) hosts the next.
    const parties = [party("h1", 2, { seats: 4 }), party("h2", 2, { seats: 8 }), party("w", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2"], hosts: [["d1", "h1"], ["d2", "h2"]] }]),
      "same_table_rotating",
      ["d1", "d2"],
      0
    );
    expect(freeSeats(draft.tables[0], byId, 8)).toBe(0);
    expect(freeSeats(draft.tables[0], byId, 8, new Set(["d2"]))).toBe(4);
    expect(tablesWithRoom(draft, byId.get("w")!, byId, 8, ["d1", "d2"], new Set(["d2"])).map((t) => t.key)).toEqual(["A"]);
  });

  it("counts a table's seats and warns of too many people from the same hosts as its free seats", () => {
    // h1 (4 seats) hosted the held first supper; h2 (8 seats) hosts the next, and c1 joined for it.
    const parties = [party("h1", 2, { seats: 4 }), party("h2", 2, { seats: 8 }), party("c1", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2", "c1"], hosts: [["d1", "h1"], ["d2", "h2"]] }]),
      "same_table_rotating",
      ["d1", "d2"],
      0
    );
    const held = new Set([supperKey("A", "d1")]);
    const settings = input(parties, { format: "same_table_rotating", dateIds: ["d1", "d2"] });
    expect(tableSeats(draft.tables[0], byId)).toBe(4);
    expect(tableSeats(draft.tables[0], byId, held)).toBe(8);
    expect(draftWarnings(draft, settings).tables[draft.tables[0].key].overSeats).toBe(true);
    expect(draftWarnings(draft, settings, held).tables[draft.tables[0].key].overSeats).toBe(false);
  });

  it("offers to seat a waiting party only at tables whose supper is still to come", () => {
    // A's supper on d2 was moved earlier and has happened; B's is still to come.
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("w", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d2", partyIds: ["h1"], hosts: [["d2", "h1"]] },
        { id: "B", date: "d2", partyIds: ["h2"], hosts: [["d2", "h2"]] },
      ]),
      "new_tables",
      ["d1", "d2"],
      0
    );
    const held = new Set([supperKey("A", "d2")]);
    const future = new Set(["d2"]);
    expect(tablesWithRoom(draft, byId.get("w")!, byId, 8, ["d1", "d2"], future, held).map((t) => t.key)).toEqual(["B"]);
    expect(tablesWithRoom(draft, byId.get("w")!, byId, 8, ["d1", "d2"], future).map((t) => t.key)).toEqual(["A", "B"]);
  });

  it("moves guests only to tables whose supper that night is still to come", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("h3", 2, { seats: 4 }), party("c1", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["h1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2", "c1"], hosts: [["d1", "h2"]] },
        { id: "C", date: "d1", partyIds: ["h3"], hosts: [["d1", "h3"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const held = new Set([supperKey("A", "d1")]);
    const { draft: moved } = moveGuests(draft, "B", byId, 8, [], held);
    expect(moved.tables.find((t) => t.key === "A")!.partyIds).toEqual(["h1"]);
    expect(moved.tables.find((t) => t.key === "C")!.partyIds).toEqual(["h3", "c1"]);

    const onlyHeld = draft.tables.filter((t) => t.key !== "C");
    const refused = moveGuests({ ...draft, tables: onlyHeld }, "B", byId, 8, [], held);
    expect(refused.noOtherTable).toBe(true);
    expect(refused.draft.tables).toEqual(onlyHeld);
  });

  it("moves nobody off a table whose supper has happened", () => {
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("c1", 2)];
    const byId = new Map(parties.map((p) => [p.id, p]));
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["h1", "c1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2"], hosts: [["d1", "h2"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const held = new Set([supperKey("A", "d1")]);
    expect(moveGuests(draft, "A", byId, 8, [], held).draft).toBe(draft);
  });

  it("keeps a held table its last party moves away from", () => {
    const draft = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: ["c1"], hosts: [["d1", "h1"]] },
        { id: "B", date: "d1", partyIds: ["h2"], hosts: [["d1", "h2"]] },
      ]),
      "new_tables",
      ["d1"],
      0
    );
    const held = new Set([supperKey("A", "d1")]);
    expect(moveParty(draft, "A", "c1", "B", held).tables.map((t) => t.key)).toEqual(["A", "B"]);
    expect(moveParty(draft, "A", "c1", "B").tables.map((t) => t.key)).toEqual(["B"]);
  });

  it("keeps a whole-rotation table emptied after its first supper, and puts it back when a saved draft lost it", () => {
    const dates = ["d1", "d2"];
    const fromPublished = draftFromPublished(
      published([
        { id: "A", partyIds: ["h1", "c1"], hosts: [["d1", "h1"], ["d2", "h1"]] },
        { id: "B", partyIds: ["h2", "c2"], hosts: [["d1", "h2"], ["d2", "h2"]] },
      ]),
      "same_table_one_host",
      dates,
      0
    );
    const held = new Set([supperKey("A", "d1"), supperKey("B", "d1")]);
    const fitted = fitDraft(fromPublished, "same_table_one_host", dates, ["h2", "c2"], held)!;
    expect(fitted.tables.map((t) => t.key)).toEqual(["A", "B"]);
    expect(fitted.tables[0].partyIds).toEqual([]);

    const lost = { ...fromPublished, tables: [{ ...fromPublished.tables[1], partyIds: ["h2", "c2", "c1"] }] };
    const restored = withHeldTables(lost, fromPublished, dates, held);
    expect(restored.tables.map((t) => t.key)).toEqual(["B", "A"]);
    expect(restored.tables[1].partyIds).toEqual(["h1"]);
    expect(restored.tables[1].hosts).toEqual([
      { rotationDateId: "d1", partyId: "h1" },
      { rotationDateId: "d2", partyId: "h1" },
    ]);
  });

  it("keeps a supper whose host withdrew with no host across saves, and gives a date added since the table's host", () => {
    const parties = [party("h2", 2, { seats: 8 }), party("c1", 2)];
    const dates = ["d1", "d2", "d3"];
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2", "c1"], hosts: [["d1", "h2"], ["d2", "h1"]] }]),
      "same_table_one_host",
      dates,
      0
    );
    const once = fitDraft(draft, "same_table_one_host", dates, ["h2", "c1"])!;
    expect(once.tables[0].hosts.map((h) => h.partyId)).toEqual(["h2", null, "h2"]);
    const saved = parseDraft(JSON.parse(JSON.stringify(once)))!;
    const again = fitDraft(saved, "same_table_one_host", dates, ["h2", "c1"])!;
    expect(again.tables[0].hosts.map((h) => h.partyId)).toEqual(["h2", null, "h2"]);
    expect(draftWarnings(again, input(parties, { dateIds: dates })).tables.A.noHost).toBe(true);
  });

  it("keeps a table whose supper has happened after everyone at it withdrew, and drops an empty one still to come", () => {
    const tables = published([
      { id: "A", date: "d1", partyIds: ["h1", "c1"], hosts: [["d1", "h1"]] },
      { id: "B", date: "d1", partyIds: ["h2", "c2"], hosts: [["d1", "h2"]] },
      { id: "C", date: "d2", partyIds: ["h1", "c1"], hosts: [["d2", "h1"]] },
      { id: "D", date: "d2", partyIds: ["h2", "c2"], hosts: [["d2", "h2"]] },
    ]);
    const draft = draftFromPublished(tables, "new_tables", ["d1", "d2"], 0);
    const held = new Set([supperKey("A", "d1"), supperKey("B", "d1")]);
    const fitted = fitDraft(draft, "new_tables", ["d1", "d2"], ["h2", "c2"], held)!;
    expect(fitted.tables.map((t) => t.key)).toEqual(["A", "B", "D"]);
    expect(fitted.tables[0]).toMatchObject({ tableId: "A", partyIds: [], hosts: [{ rotationDateId: "d1", partyId: null }] });
    const parties = [party("h2", 2, { seats: 8 }), party("c2", 2)];
    const settings = input(parties, { format: "new_tables", dateIds: ["d1", "d2"] });
    expect(draftWarnings(fitted, settings, held).tables.A.noHost).toBe(false);
    expect(fitDraft(draft, "new_tables", ["d1", "d2"], ["h2", "c2"])!.tables.map((t) => t.key)).toEqual(["B", "D"]);
  });

  it("puts back a held table that an older saved draft lost", () => {
    const fromPublished = draftFromPublished(
      published([
        { id: "A", date: "d1", partyIds: [], hosts: [["d1", "h1"]] },
        { id: "B", date: "d2", partyIds: ["h2"], hosts: [["d2", "h2"]] },
      ]),
      "new_tables",
      ["d1", "d2"],
      0
    );
    const lost = { ...fromPublished, tables: [fromPublished.tables[1]] };
    const held = new Set([supperKey("A", "d1")]);
    expect(withHeldTables(lost, fromPublished, ["d1", "d2"], held).tables.map((t) => t.key)).toEqual(["B", "A"]);
    expect(withHeldTables(fromPublished, fromPublished, ["d1", "d2"], held)).toBe(fromPublished);
    expect(withHeldTables(lost, fromPublished, ["d1", "d2"], new Set())).toBe(lost);
  });

  it("swaps two dates' hosts at a table where hosts take turns", () => {
    const draft = draftFromPublished(
      published([{ id: "A", partyIds: ["h1", "h2"], hosts: [["d1", "h1"], ["d2", "h2"], ["d3", "h1"]] }]),
      "same_table_rotating",
      ["d1", "d2", "d3"],
      0
    );
    expect(swapHostTurns(draft, "A", "d2", "d3").tables[0].hosts.map((h) => h.partyId)).toEqual(["h1", "h1", "h2"]);
  });
});

describe("shuffle, keeping last rotations' tablemates apart", () => {
  // Four tables last rotation, each a host couple, two couples and a single.
  const lastRotation: string[][][] = [];
  const parties: ShuffleParty[] = [];
  for (const t of ["A", "B", "C", "D"]) {
    parties.push(party(`${t}1`, 2, { seats: 8 }), party(`${t}2`, 2), party(`${t}3`, 2), party(`${t}4`, 1));
    lastRotation.push([`${t}1`, `${t}2`, `${t}3`, `${t}4`].map((id) => [`${id}-person`]));
  }
  const current = parties.map((p) => ({ id: p.id, profileIds: [`${p.id}-person`] }));
  const pastPairs = pastPairsFromHistory(current, lastRotation);

  for (const format of ["same_table_one_host", "same_table_rotating", "new_tables"] as const) {
    it(`seats nobody with last rotation's tablemates when there are enough people: ${format}`, () => {
      for (let seed = 1; seed <= 20; seed++) {
        const settings = input(parties, {
          format,
          dateIds: format === "new_tables" ? ["d1"] : ["d1", "d2", "d3"],
          allowBackToBack: true,
          pastPairs,
          seed,
        });
        const warnings = draftWarnings(shuffle(settings), settings);
        expect(Object.values(warnings.tables).flatMap((w) => w.repeatPairs)).toEqual([]);
      }
    });
  }

  it("keeps a repeat when the only way to avoid it leaves a single alone", () => {
    const few = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("c1", 2), party("s1", 1), party("s2", 1)];
    const settings = input(few, { pastPairs: [["s1", "s2"]], tableSize: { min: 2, max: 4 } });
    const warnings = draftWarnings(shuffle(settings), settings);
    expect(Object.values(warnings.tables).flatMap((w) => w.repeatPairs.map((pair) => [...pair].sort()))).toEqual([["s1", "s2"]]);
  });
});

describe("choices and drafts for new tables each supper", () => {
  const published = [
    { id: "A", rotationDateId: "d1", position: 0, partyIds: ["h1", "c1"], hosts: [{ rotationDateId: "d1", partyId: "h1" }] },
    { id: "B", rotationDateId: "d2", position: 1, partyIds: ["h2", "c2"], hosts: [{ rotationDateId: "d2", partyId: "h2" }] },
  ];

  it("reads a move or swap choice whose table key has its own colon", () => {
    expect(parseMoveChoice("move:d1:2")).toEqual({ kind: "move", key: "d1:2", other: "" });
    expect(parseMoveChoice("swap:d1:2:p9")).toEqual({ kind: "swap", key: "d1:2", other: "p9" });
    expect(parseMoveChoice("swap:t1:p9")).toEqual({ kind: "swap", key: "t1", other: "p9" });
  });

  it("drops a shuffle's tables for a date already held and keeps its tables for later dates", () => {
    const fromPublished = draftFromPublished(published, "new_tables", ["d1", "d2"], 0);
    const parties = [party("h1", 2, { seats: 8 }), party("h2", 2, { seats: 8 }), party("c1", 2), party("c2", 2)];
    const shuffled = shuffle(input(parties, { format: "new_tables", dateIds: ["d1", "d2"] }));
    const restored = withHeldTables(shuffled, fromPublished, ["d1", "d2"], new Set([supperKey("A", "d1")]));
    expect(restored.tables.filter((t) => t.rotationDateId === "d1")).toEqual([fromPublished.tables[0]]);
    expect(restored.tables.filter((t) => t.rotationDateId === "d2")).toEqual(
      shuffled.tables.filter((t) => t.rotationDateId === "d2")
    );
  });

  it("drops a whole-rotation shuffle made after a supper was held", () => {
    const fromPublished = draftFromPublished(
      [{ ...published[0], rotationDateId: null, hosts: ["d1", "d2"].map((d) => ({ rotationDateId: d, partyId: "h1" })) }],
      "same_table_one_host",
      ["d1", "d2"],
      0
    );
    const parties = [party("h1", 2, { seats: 8 }), party("c1", 2)];
    const shuffled = shuffle(input(parties, { dateIds: ["d1", "d2"] }));
    const restored = withHeldTables(shuffled, fromPublished, ["d1", "d2"], new Set([supperKey("A", "d1")]));
    expect(restored.tables).toEqual(fromPublished.tables);
  });

  it("takes a larger host set when the smallest leaves a later date with two in a row", () => {
    const parties = [
      party("a", 1, { seats: 8, unavailable: ["d1", "d2"] }),
      party("b", 1, { seats: 4, unavailable: ["d2", "d4"] }),
      party("c", 1, { seats: 4, unavailable: ["d2", "d4"] }),
      party("d", 1, { seats: 8, unavailable: ["d1", "d3", "d4"] }),
      ...["e", "f", "g", "h"].map((id) => party(id, 1)),
    ];
    const settings = input(parties, { format: "new_tables", dateIds: ["d1", "d2", "d3", "d4"] });
    for (const seed of [1, 2, 3, 42, 1000]) {
      const draft = shuffle({ ...settings, seed });
      const warnings = Object.values(draftWarnings(draft, settings).tables);
      expect(warnings.flatMap((w) => w.backToBack)).toEqual([]);
      expect(warnings.some((w) => w.overSeats || w.noHost)).toBe(false);
    }
  });

  it("passes over hosts whose seats cannot take whole couples", () => {
    const parties = [
      party("a", 2, { seats: 8, unavailable: ["d1", "d2"] }),
      party("b", 2, { seats: 5, unavailable: ["d1", "d2", "d4"] }),
      party("c", 2, { seats: 7, unavailable: ["d1", "d2", "d4"] }),
      party("d", 2, { seats: 8, unavailable: ["d2", "d4"] }),
      party("e", 2, { seats: 12, unavailable: ["d1", "d3", "d4"] }),
      party("f", 2, { seats: 4, unavailable: ["d2", "d3"] }),
    ];
    const settings = input(parties, { format: "new_tables", dateIds: ["d1", "d2", "d3", "d4"], tableSize: { min: 6, max: 12 } });
    for (const seed of [1, 2, 3, 42, 1000]) {
      const draft = shuffle({ ...settings, seed });
      const warnings = Object.values(draftWarnings(draft, settings).tables);
      expect(warnings.flatMap((w) => w.backToBack)).toEqual([]);
      expect(warnings.some((w) => w.overSeats || w.noHost)).toBe(false);
    }
  });
});
