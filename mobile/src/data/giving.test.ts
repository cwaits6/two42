import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { canManageFund, giveFunds, hiddenFunds, managesGiving, readGive, type FundMethodRow, type FundRow, type HiddenFundRow } from "./giving";
import type { HiddenPerson } from "./hiddenPeople";
import { hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group = (permissions: string[] = []) => ({ groupId: "g1", isLeader: false, permissions });
// Evening of June 9 in Chicago, already June 10 in UTC.
const NOW = new Date("2027-06-10T02:00:00Z");

const person = (id: string, first: string, last: string, preferred: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: preferred,
  suffix: null,
  avatar_url: `stored/${id}.jpg`,
});

const fund = (fields: Partial<FundRow> = {}): FundRow => ({
  id: "f1",
  name: "Benevolence Fund",
  description: "Helps with an unexpected need.",
  retire_on: null,
  steward_id: "p1",
  steward_role: null,
  needs_review: false,
  steward: person("p1", "Linda", "Park"),
  co_steward: null,
  ...fields,
});

const method = (fields: Partial<FundMethodRow> = {}): FundMethodRow => ({
  fund_id: "f1",
  method: "venmo",
  custom_handle: "@linda-park",
  display_order: 0,
  ...fields,
});

type Result = { data: unknown; error: unknown };

function stubClient(results: Record<string, Result>, hidden?: HiddenPerson[] | Result) {
  const calls: unknown[][] = [];
  const client = {
    from(table: string) {
      calls.push(["from", table]);
      const record =
        (name: string) =>
        (...args: unknown[]) => (calls.push([name, ...args]), query);
      const query: Record<string, unknown> = {
        select: record("select"),
        eq: record("eq"),
        or: record("or"),
        in: record("in"),
        order: record("order"),
        maybeSingle: () => Promise.resolve(results[table]),
        then: (resolve: (r: Result) => void) => resolve(results[table]),
      };
      return query;
    },
    rpc: () => hiddenRpc(hidden),
  } as unknown as SupabaseClient;
  /** The calls made on one table's query, in order. */
  const on = (table: string) => {
    const start = calls.findIndex((call) => call[0] === "from" && call[1] === table);
    if (start < 0) return null;
    const rest = calls.slice(start + 1);
    const end = rest.findIndex((call) => call[0] === "from");
    return end < 0 ? rest : rest.slice(0, end);
  };
  return { client, on };
}

const ok = (data: unknown): Result => ({ data, error: null });
const results = (overrides: Record<string, Result> = {}) => ({
  giving_funds: ok([fund()]),
  giving_fund_methods: ok([method()]),
  site_settings: ok(null),
  ...overrides,
});

describe("giveFunds", () => {
  it("shows a fund with who it goes to and its methods in their order", () => {
    const [shown] = giveFunds(
      [fund({ steward_role: "Treasurer", retire_on: "2027-06-20" })],
      [method({ method: "zelle", custom_handle: "linda@example.test", display_order: 2 }), method({ display_order: 1 })],
    );
    expect(shown).toMatchObject({
      id: "f1",
      name: "Benevolence Fund",
      tag: "Through Jun 20, 2027",
      stewardNames: "Linda Park",
      role: "Treasurer",
      stewards: [{ name: "Linda Park", initials: "LP", photo: "stored/p1.jpg" }],
    });
    expect(shown.methods.map((m) => [m.method, m.handle])).toEqual([
      ["venmo", "@linda-park"],
      ["zelle", "linda@example.test"],
    ]);
  });

  it("names a second person after the first one's first name", () => {
    const [shown] = giveFunds([fund({ steward: person("p1", "Linda", "Park", "Lin"), co_steward: person("p2", "Ray", "Park") })], [method()]);
    expect(shown.stewardNames).toBe("Lin & Ray Park");
    expect(shown.stewards.map((s) => s.initials)).toEqual(["LP", "RP"]);
  });

  it.each([
    ["is waiting on review", fund({ needs_review: true })],
    ["has no recipient", fund({ steward_id: null })],
    ["has a recipient the member can't read", fund({ steward: null })],
  ])("leaves out a fund that %s", (_why, row) => {
    expect(giveFunds([row], [method()])).toEqual([]);
  });

  it("leaves out a fund with no payment method, and a method with no account", () => {
    expect(giveFunds([fund()], [])).toEqual([]);
    expect(giveFunds([fund()], [method({ custom_handle: "" })])).toEqual([]);
    expect(giveFunds([fund()], [method({ fund_id: "other" })])).toEqual([]);
  });

  it("keeps the order the funds were read in", () => {
    const rows = [fund({ id: "f2", name: "Second" }), fund({ id: "f1", name: "First" })];
    expect(giveFunds(rows, [method(), method({ fund_id: "f2" })]).map((f) => f.id)).toEqual(["f2", "f1"]);
  });
});

describe("readGive", () => {
  it("reads the group's live funds in the member's church, in the web's order", async () => {
    const { client, on } = stubClient(results());
    const read = await readGive(client, viewer, group(), NOW);
    expect(read.funds.map((f) => f.name)).toEqual(["Benevolence Fund"]);
    const [select, ...filters] = on("giving_funds")!;
    expect(select[0]).toBe("select");
    expect(filters).toEqual([
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["eq", "is_active", true],
      ["or", "retire_on.is.null,retire_on.gte.2027-06-09"],
      ["order", "display_order"],
      ["order", "created_at"],
    ]);
  });

  it("reads only those funds' methods, in the member's church and group", async () => {
    const { client, on } = stubClient(results());
    await readGive(client, viewer, group(), NOW);
    expect(on("giving_fund_methods")).toEqual([
      ["select", "fund_id, method, custom_handle, display_order"],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["in", "fund_id", ["f1"]],
    ]);
  });

  it("shows a fund that goes to hidden people, with their names and photos", async () => {
    const row = fund({ steward_id: "h1", steward: null, co_steward_id: "h2", co_steward: null });
    const { client } = stubClient(results({ giving_funds: ok([row]) }), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill"),
    ]);
    const { funds } = await readGive(client, viewer, group(), NOW);
    expect(funds[0].stewardNames).toBe("Ruth & Rita Quill");
    expect(funds[0].stewards.map((s) => s.photo)).toEqual(["stored/h1.jpg", "stored/h2.jpg"]);
  });

  it("names the hidden person a paused fund goes to", async () => {
    const row = fund({ steward_id: "h1", steward: null, needs_review: true });
    const { client } = stubClient(results({ giving_funds: ok([row]) }), [hiddenPerson("h1", "Ruth", "Fixtureton")]);
    const read = await readGive(client, viewer, group(["giving"]), NOW);
    expect(read.funds).toEqual([]);
    expect(read.hidden?.map((f) => f.stewardName)).toEqual(["Ruth Fixtureton"]);
  });

  it("fails when the hidden people can't be read, rather than leave their funds out", async () => {
    const { client } = stubClient(results(), { data: null, error: { message: "boom" } });
    await expect(readGive(client, viewer, group(), NOW)).rejects.toBeInstanceOf(ReadError);
  });

  it("doesn't read methods when the group has no funds", async () => {
    // Only leaders may add funds here, so there is no hidden list to read either.
    const { client, on } = stubClient(results({ giving_funds: ok([]), site_settings: ok({ value: "leaders" }) }));
    expect((await readGive(client, viewer, group(), NOW)).funds).toEqual([]);
    expect(on("giving_fund_methods")).toBeNull();
  });

  it.each(["giving_funds", "giving_fund_methods"])("fails when the %s read fails", async (table) => {
    const { client } = stubClient(results({ [table]: { data: null, error: { message: "boom" } } }));
    await expect(readGive(client, viewer, group(), NOW)).rejects.toBeInstanceOf(ReadError);
  });

  describe("who may add a fund", () => {
    const canAdd = async (permissions: string[], setting: Result) =>
      (await readGive(stubClient(results({ site_settings: setting })).client, viewer, group(permissions), NOW)).canAdd;

    it("reads the church's own setting", async () => {
      const { client, on } = stubClient(results());
      await readGive(client, viewer, group(), NOW);
      expect(on("site_settings")).toEqual([
        ["select", "value"],
        ["eq", "org_id", "o1"],
        ["eq", "key", "giving_manage_mode"],
      ]);
    });

    it.each([
      ["a member, when the church has no setting", [], ok(null), true],
      ["a member, when members may add their own", [], ok({ value: "stewards" }), true],
      ["a member, when only leaders may", [], ok({ value: "leaders" }), false],
      ["someone with Manage giving, when only leaders may", ["giving"], ok({ value: "leaders" }), true],
      ["a member, when the setting can't be read", [], { data: null, error: { message: "boom" } }, true],
    ])("is %s: %s", async (_who, permissions, setting, expected) => {
      expect(await canAdd(permissions as string[], setting as Result)).toBe(expected);
    });
  });
});

describe("who may edit a fund", () => {
  it("is whoever manages giving, or its recipient when the church lets members run their own", () => {
    expect(canManageFund({ steward_id: "p1" }, "u1", true, false)).toBe(true);
    expect(canManageFund({ steward_id: "u1" }, "u1", false, true)).toBe(true);
    expect(canManageFund({ steward_id: "u1" }, "u1", false, false)).toBe(false);
    expect(canManageFund({ steward_id: "p1" }, "u1", false, true)).toBe(false);
  });

  it("counts a leader as managing giving", () => {
    expect(managesGiving({ isLeader: true, permissions: [] })).toBe(true);
    expect(managesGiving({ isLeader: false, permissions: ["giving"] })).toBe(true);
    expect(managesGiving({ isLeader: false, permissions: ["lessons"] })).toBe(false);
  });

  it("keeps a fund with no payment method only for whoever can fix it", () => {
    expect(giveFunds([fund()], [], () => true)).toEqual([expect.objectContaining({ id: "f1", methods: [], canManage: true })]);
    expect(giveFunds([fund()], [], () => false)).toEqual([]);
  });
});

describe("hiddenFunds", () => {
  const row = (over: Partial<HiddenFundRow> = {}): HiddenFundRow => ({
    id: "h1",
    name: "Retreat",
    steward_id: "u1",
    steward_role: null,
    needs_review: true,
    is_active: true,
    retire_on: null,
    steward: { first_name: "Linda", last_name: "Park", preferred_name: null, suffix: null },
    ...over,
  });

  it("lists every fund Give leaves out for whoever manages giving, with its methods in Give's order", () => {
    const rows = [row(), row({ id: "h2", steward_id: "p2", needs_review: false, is_active: false, steward: null }), row({ id: "f1" })];
    const methods = [
      { fund_id: "h1", method: "zelle" as const },
      { fund_id: "h1", method: "venmo" as const },
    ];
    expect(hiddenFunds(rows, methods, new Set(["f1"]), "u1", true)).toEqual([
      expect.objectContaining({ id: "h1", stewardName: "Linda Park", methods: ["venmo", "zelle"] }),
      expect.objectContaining({ id: "h2", stewardName: null, methods: [] }),
    ]);
  });

  it("lists only the funds the member receives for anyone else: waiting on a leader, retired, or past their last day", () => {
    const rows = [
      row(),
      row({ id: "h2", needs_review: false, is_active: false }),
      row({ id: "h3", needs_review: false, retire_on: "2020-01-01" }),
      row({ id: "h4", steward_id: "p2" }),
      row({ id: "h5", steward_id: "p2", needs_review: false, is_active: false }),
      row({ id: "f1", needs_review: false }),
    ];
    expect(hiddenFunds(rows, [], new Set(["f1"]), "u1", false).map((f) => f.id)).toEqual(["h1", "h2", "h3"]);
  });
});

describe("readGive's hidden funds", () => {
  it("reads them for whoever may add a fund, in the member's church and group", async () => {
    const { client } = stubClient(results());
    const read = await readGive(client, viewer, group(["giving"]), NOW);
    expect(read).toMatchObject({ canManageGiving: true, stewardsCanManage: true, today: "2027-06-09", hiddenReference: null });
    expect(read.hidden).toEqual([]);
  });

  it("says they were not read when only they couldn't be", async () => {
    const { client } = stubClient(results());
    const dropped = stubClient(results({ giving_funds: { data: null, error: { message: "boom" } } })).client;
    const from = client.from.bind(client);
    let asked = 0;
    client.from = ((table: string) => (table === "giving_funds" && ++asked === 2 ? dropped : { from }).from(table)) as typeof client.from;
    expect(await readGive(client, viewer, group(["giving"]), NOW)).toMatchObject({ hidden: null, unreadParts: ["hidden", "hiddenReference"] });
  });

  it("reads none for a member who may not add a fund", async () => {
    const { client } = stubClient(results({ site_settings: ok({ value: "leaders" }) }));
    expect((await readGive(client, viewer, group(), NOW)).hidden).toEqual([]);
  });
});
