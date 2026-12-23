import { logError } from "@/log";
import type { FundMethodInput } from "@/shared/givingFunds";

import { ReadError } from "./backend";
import { deleteFund, fundMembers, readFundForm, saveFund, setFundLive, type FundPayload } from "./fundWrites";
import { failed, has, ok, recordingClient, type Result, type Statement } from "./recordingClient";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
// Evening of June 9 in Chicago, already June 10 in UTC.
const NOW = new Date("2027-06-10T02:00:00Z");

const PAYLOAD: FundPayload = {
  name: "Benevolence Fund",
  description: null,
  steward_id: "u1",
  co_steward_id: null,
  steward_role: null,
  retire_on: null,
};

const off = { enabled: false, custom: "" };
const METHODS: FundMethodInput = {
  venmo: { enabled: true, custom: " @linda " },
  paypal: off,
  cashapp: off,
  zelle: { enabled: true, custom: "linda@example.test" },
  wallet: off,
};

beforeEach(() => jest.mocked(logError).mockClear());

const profile = (id: string, over: object = {}) => ({
  id,
  first_name: id,
  last_name: "Park",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  role: "member",
  has_login: true,
  ...over,
});

describe("fundMembers", () => {
  it("offers the group's members with an account, by last then first name", () => {
    const rows = [
      profile("Ray"),
      { ...profile("Ann"), last_name: "Adams" },
      profile("Lin"),
      profile("Pending", { role: "pending" }),
      profile("NoLogin", { has_login: false }),
    ].map((person) => ({ profile_id: person.id, profiles: person }));
    expect(fundMembers([...rows, { profile_id: "gone", profiles: null }]).map((m) => m.id)).toEqual(["Ann", "Lin", "Ray"]);
  });

  it("offers a hidden person with an account, by name and photo", () => {
    const hidden = new Map([
      ["h1", hiddenPerson("h1", "Ruth", "Fixtureton")],
      ["h2", hiddenPerson("h2", "Rita", "Quill", { has_login: false })],
    ]);
    const rows = [...hidden.keys()].map((profile_id) => ({ profile_id, profiles: null }));
    expect(fundMembers(rows, hidden)).toEqual([{ id: "h1", name: "Ruth Fixtureton", initials: "RF", photo: "stored/h1.jpg" }]);
  });
});

describe("readFundForm", () => {
  const answers = (over: Record<string, Result> = {}) => (s: Statement) =>
    over[s.table] ??
    ({
      group_members: ok([{ profiles: profile("u1") }]),
      giving_funds: ok({ id: "f1", name: "Fund", steward_id: "u1" }),
      giving_fund_methods: ok([{ method: "venmo", custom_handle: "@x" }]),
      site_settings: ok(null),
    } as Record<string, Result>)[s.table];

  it("reads the members with named columns, never email, and the fund with its methods", async () => {
    const { client, statements } = recordingClient(answers());
    const read = await readFundForm(client, viewer, "g1", "f1", NOW);
    expect(read).toMatchObject({
      fund: { id: "f1", methods: [{ method: "venmo", custom_handle: "@x" }] },
      stewardsCanManage: true,
      today: "2027-06-09",
    });
    expect(read.members.map((m) => m.id)).toEqual(["u1"]);
    const members = statements.find((s) => s.table === "group_members")!;
    expect(members.columns).not.toContain("email");
    expect(members.columns).not.toContain("*");
    for (const statement of statements) expect(has(statement, "eq", "org_id", "o1")).toBe(true);
  });

  it.each(["giving_funds", "giving_fund_methods", "group_members"])("fails the whole read when %s fails", async (table) => {
    const { client } = recordingClient(answers({ [table]: failed() }));
    await expect(readFundForm(client, viewer, "g1", "f1", NOW)).rejects.toBeInstanceOf(ReadError);
  });

  it("offers the hidden people it read", async () => {
    const { client } = recordingClient(answers({ group_members: ok([{ profile_id: "h1", profiles: null }]) }), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
    ]);
    expect((await readFundForm(client, viewer, "g1", null, NOW)).members.map((m) => m.name)).toEqual(["Ruth Fixtureton"]);
  });

  it("reads no fund when adding", async () => {
    const { client, statements } = recordingClient(answers());
    expect((await readFundForm(client, viewer, "g1", null, NOW)).fund).toBeNull();
    expect(statements.some((s) => s.table === "giving_funds")).toBe(false);
  });
});

describe("saveFund", () => {
  it("adds the fund, then upserts the methods that are on, then prunes the rest", async () => {
    const { client, statements } = recordingClient((s) => (s.op === "insert" ? ok({ id: "f9" }) : ok(null)));
    await expect(saveFund(client, viewer, "g1", null, PAYLOAD, METHODS, false)).resolves.toEqual({ ok: true, id: "f9" });
    expect(statements.map((s) => `${s.table}:${s.op}`)).toEqual([
      "giving_funds:insert",
      "giving_fund_methods:upsert",
      "giving_fund_methods:delete",
    ]);
    expect(statements[0].values).toMatchObject({ ...PAYLOAD, group_id: "g1", created_by: "u1", updated_at: expect.any(String) });
    expect(statements[1].values).toEqual([
      { fund_id: "f9", group_id: "g1", method: "venmo", custom_handle: "@linda", display_order: 0 },
      { fund_id: "f9", group_id: "g1", method: "zelle", custom_handle: "linda@example.test", display_order: 3 },
    ]);
    expect(has(statements[2], "in", "method", ["paypal", "cashapp", "wallet"])).toBe(true);
    expect(has(statements[2], "eq", "fund_id", "f9")).toBe(true);
  });

  it("saves a fund by its id and confirms it last", async () => {
    const { client, statements } = recordingClient((s) => ok(s.op === "update" ? [{ id: "f1" }] : null));
    await expect(saveFund(client, viewer, "g1", "f1", PAYLOAD, METHODS, true)).resolves.toEqual({ ok: true, id: "f1" });
    expect(statements.map((s) => `${s.table}:${s.op}`)).toEqual([
      "giving_funds:update",
      "giving_fund_methods:upsert",
      "giving_fund_methods:delete",
      "giving_funds:update",
    ]);
    expect(statements[3].values).toEqual({ needs_review: false, updated_at: expect.any(String) });
    expect(has(statements[3], "eq", "steward_id", "u1")).toBe(true);
    expect(has(statements[3], "is", "co_steward_id", null)).toBe(true);
    expect(has(statements[0], "eq", "id", "f1")).toBe(true);
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("refuses a save that matched no fund, and writes no methods", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(saveFund(client, viewer, "g1", "f1", PAYLOAD, METHODS, false)).resolves.toEqual({
      ok: false,
      message: "Couldn't save the fund. Try again.",
    });
    expect(statements).toHaveLength(1);
  });

  it("refuses an add that failed", async () => {
    const { client } = recordingClient(() => failed("42501"));
    await expect(saveFund(client, viewer, "g1", null, PAYLOAD, METHODS, false)).resolves.toEqual({
      ok: false,
      message: "Couldn't add the fund. Try again.",
    });
  });

  it("prunes nothing after a failed upsert, and says the fund saved with the new fund's id", async () => {
    const { client, statements } = recordingClient((s) =>
      s.op === "insert" ? ok({ id: "f9" }) : s.op === "upsert" ? failed() : ok(null),
    );
    await expect(saveFund(client, viewer, "g1", null, PAYLOAD, METHODS, true)).resolves.toEqual({
      ok: false,
      message: "Fund saved, but couldn't save its payment methods. Try again.",
      changed: true,
      id: "f9",
    });
    expect(statements.map((s) => s.op)).toEqual(["insert", "upsert"]);
  });

  it("says the fund saved when the confirm matched no row", async () => {
    const { client } = recordingClient((s) =>
      s.op === "update" && (s.values as { needs_review?: boolean }).needs_review === false ? ok([]) : ok(s.op === "update" ? [{ id: "f1" }] : null),
    );
    await expect(saveFund(client, viewer, "g1", "f1", PAYLOAD, METHODS, true)).resolves.toEqual({
      ok: false,
      message: "Couldn't confirm the fund. Try again.",
      changed: true,
      id: "f1",
    });
  });
});

describe("setFundLive", () => {
  it("retires the fund", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "f1" }]));
    await expect(setFundLive(client, viewer, "g1", { id: "f1", retire_on: null }, false, "2027-06-09")).resolves.toEqual({ ok: true });
    expect(statements[0].values).toEqual({ is_active: false, updated_at: expect.any(String) });
  });

  it("reopens the fund, dropping a last day that has passed", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "f1" }]));
    await setFundLive(client, viewer, "g1", { id: "f1", retire_on: "2027-01-01" }, true, "2027-06-09");
    expect(statements[0].values).toEqual({ is_active: true, retire_on: null, updated_at: expect.any(String) });
  });

  it("reopens only while the last day is the one that was read", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "f1" }]));
    await setFundLive(client, viewer, "g1", { id: "f1", retire_on: "2027-01-01" }, true, "2027-06-09");
    await setFundLive(client, viewer, "g1", { id: "f1", retire_on: null }, true, "2027-06-09");
    expect(has(statements[0], "eq", "retire_on", "2027-01-01")).toBe(true);
    expect(has(statements[1], "is", "retire_on", null)).toBe(true);
  });

  it("refuses when no row matched", async () => {
    const { client } = recordingClient(() => ok([]));
    await expect(setFundLive(client, viewer, "g1", { id: "f1", retire_on: null }, true, "2027-06-09")).resolves.toEqual({
      ok: false,
      message: "Couldn't reopen the fund. Try again.",
    });
  });
});

describe("deleteFund", () => {
  it("deletes the one fund, scoped to the org and the group", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "f1" }]));
    await expect(deleteFund(client, viewer, "g1", "f1")).resolves.toEqual({ ok: true });
    expect(statements[0]).toMatchObject({ table: "giving_funds", op: "delete", columns: "id" });
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "eq", "group_id", "g1")).toBe(true);
  });

  it("refuses when no row matched", async () => {
    const { client } = recordingClient(() => ok([]));
    await expect(deleteFund(client, viewer, "g1", "f1")).resolves.toEqual({ ok: false, message: "Couldn't delete the fund. Try again." });
  });
});
