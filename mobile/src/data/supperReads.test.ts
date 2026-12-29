import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import type { HiddenPerson } from "./hiddenPeople";
import { has, ok, pagingClient } from "./recordingClient";
import { currentRotation, loadRotationData, managesSupperClub, readNextSupper, readSupperClub, supperClubEnabled } from "./supperReads";
import type { RotationRow } from "./supperTypes";
import { hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;

function settings(answer: { data: unknown; error: unknown }) {
  const filters: [string, unknown][] = [];
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    },
    maybeSingle: async () => answer,
  };
  return { client: { from: () => builder } as unknown as SupabaseClient, filters };
}

const rotation = (id: string, status: RotationRow["status"]) => ({ id, status }) as RotationRow;

describe("supperClubEnabled", () => {
  it("reads the group's setting inside the member's org", async () => {
    const { client, filters } = settings({ data: { supper_club_enabled: true }, error: null });
    await expect(supperClubEnabled(client, viewer, "g1")).resolves.toBe(true);
    expect(filters).toEqual([
      ["org_id", "o1"],
      ["group_id", "g1"],
    ]);
  });

  it("is off when the setting is off or missing, and gives no answer when it couldn't be read", async () => {
    await expect(supperClubEnabled(settings({ data: { supper_club_enabled: false }, error: null }).client, viewer, "g1")).resolves.toBe(false);
    await expect(supperClubEnabled(settings({ data: null, error: null }).client, viewer, "g1")).resolves.toBe(false);
    await expect(supperClubEnabled(settings({ data: null, error: { code: "500" } }).client, viewer, "g1")).rejects.toMatchObject({ refused: false });
  });
});

it("picks the rotation taking sign-ups or running, then a draft, then the last ended", () => {
  expect(currentRotation([rotation("a", "ended"), rotation("b", "draft"), rotation("c", "published")])?.id).toBe("c");
  expect(currentRotation([rotation("a", "ended"), rotation("b", "draft")])?.id).toBe("b");
  expect(currentRotation([rotation("a", "ended"), rotation("z", "ended")])?.id).toBe("a");
  expect(currentRotation([])).toBeNull();
});

it("lets a leader or a holder of the Supper club permission manage it", () => {
  expect(managesSupperClub({ isLeader: true, permissions: [] })).toBe(true);
  expect(managesSupperClub({ isLeader: false, permissions: ["supper_club"] })).toBe(true);
  expect(managesSupperClub({ isLeader: false, permissions: ["serving"] })).toBe(false);
});

type Answer = { data: unknown; error: unknown };
type Call = { table: string; select: string; filters: [method: string, ...args: unknown[]][] };

/** A client that answers each table's queries in the order given, recording what each one asked. */
function stubClient(results: Record<string, Answer[]>, hidden?: HiddenPerson[] | Answer) {
  const calls: Call[] = [];
  const left = Object.fromEntries(Object.entries(results).map(([table, answers]) => [table, [...answers]]));
  const query = (call: Call): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === "then") {
            return (resolve: (answer: Answer) => void) => resolve(left[call.table]?.shift() ?? { data: [], error: null });
          }
          return (...args: unknown[]) => {
            if (key === "select") call.select = String(args[0]);
            else call.filters.push([String(key), ...args]);
            return query(call);
          };
        },
      },
    );
  const client = {
    from: (table: string) => {
      const call: Call = { table, select: "", filters: [] };
      calls.push(call);
      return query(call);
    },
    rpc: () => hiddenRpc(hidden),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const rowsOf = (...data: unknown[]): Answer => ({ data, error: null });
const everyCallInOrg = (calls: Call[]) =>
  calls.every((c) => c.filters.some(([method, column, value]) => method === "eq" && column === "org_id" && value === "o1"));
const member = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const NOW = new Date("2026-11-04T12:00:00Z");

describe("readNextSupper", () => {
  const published = {
    group_settings: [rowsOf({ supper_club_enabled: true })],
    supper_rotations: [rowsOf({ id: "r1", title: "Winter suppers", bring_list_enabled: true })],
    supper_party_members: [rowsOf({ party_id: "p1" }), rowsOf({ profile_id: "u7" }, { profile_id: "u8" })],
    supper_seats: [rowsOf({ table_id: "t1" })],
    suppers: [rowsOf({ id: "s1", starts_at: "2026-11-08T23:00:00Z", host_party_id: "p2" })],
    supper_party_addresses: [
      rowsOf({ party_id: "p2", address_line1: "101 Example Street", address_line2: null, city: "Springfield", state: "IL", postal_code: "62701" }),
    ],
    supper_replies: [rowsOf({ status: "going" })],
    supper_contributions: [rowsOf({ item: "Dessert" })],
    profiles: [rowsOf({ id: "u7", first_name: "Ava", preferred_name: null }, { id: "u8", first_name: "Noah", preferred_name: null })],
  };

  it("reads the member's next supper, every query inside their church and none asking for an email", async () => {
    const { client, calls } = stubClient(published);
    const next = await readNextSupper(client, member, "g1", NOW);
    expect(next).toMatchObject({
      startsAt: "2026-11-08T23:00:00Z",
      rotationTitle: "Winter suppers",
      isHost: false,
      hostNames: "Ava and Noah",
      reply: "going",
      bringing: "Dessert",
    });
    expect(next?.address).toContain("101 Example Street");
    expect(everyCallInOrg(calls)).toBe(true);
    expect(calls.map((c) => c.select).join(" ")).not.toMatch(/email|\*/);
    expect(calls.find((c) => c.table === "suppers")!.filters).toContainEqual(["gt", "starts_at", NOW.toISOString()]);
  });

  it("names a hidden host", async () => {
    const { client } = stubClient({ ...published, profiles: [rowsOf({ id: "u7", first_name: "Ava", last_name: "Lee", preferred_name: null })] }, [
      hiddenPerson("u8", "Ruth", "Fixtureton"),
    ]);
    expect((await readNextSupper(client, member, "g1", NOW))?.hostNames).toBe("Ava and Ruth");
  });

  it("asks only for a published rotation and a seat the member still holds", async () => {
    const { client, calls } = stubClient(published);
    await readNextSupper(client, member, "g1", NOW);
    expect(calls.find((c) => c.table === "supper_rotations")!.filters).toContainEqual(["eq", "status", "published"]);
    expect(calls.find((c) => c.table === "supper_seats")!.filters).toContainEqual(["is", "left_at", null]);
  });

  it("asks nothing more once the group has the Supper club off", async () => {
    const { client, calls } = stubClient({ group_settings: [rowsOf({ supper_club_enabled: false })] });
    await expect(readNextSupper(client, member, "g1", NOW)).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("is nothing for someone who is in no party, or at no table", async () => {
    const noParty = stubClient({ ...published, supper_party_members: [rowsOf()] });
    await expect(readNextSupper(noParty.client, member, "g1", NOW)).resolves.toBeNull();
    const noSeat = stubClient({ ...published, supper_seats: [rowsOf()] });
    await expect(readNextSupper(noSeat.client, member, "g1", NOW)).resolves.toBeNull();
  });

  it("fails when a read fails", async () => {
    const { client } = stubClient({ ...published, suppers: [{ data: null, error: { code: "500" } }] });
    await expect(readNextSupper(client, member, "g1", NOW)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readSupperClub", () => {
  const group = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
  const rotationRow = (status: string) => ({
    id: "r1",
    title: "Winter suppers",
    status,
    format: "same_table_rotating",
    signup_closes_on: "2026-10-01",
    previous_rotation_id: null,
    bring_list_enabled: false,
  });

  it("stops at a group with no rotation", async () => {
    const { client, calls } = stubClient({});
    const read = await readSupperClub(client, member, group, NOW);
    expect(read).toMatchObject({ rotation: null, data: null, canManage: false });
    expect(calls.map((c) => c.table).sort()).toEqual(["group_settings", "supper_rotations"]);
    expect(everyCallInOrg(calls)).toBe(true);
  });

  it.each([
    ["no rotation", []],
    ["a draft", [rotationRow("draft")]],
    ["sign-ups open", [{ ...rotationRow("open"), signup_closes_on: "2099-01-01" }]],
    ["sign-ups closed", [rotationRow("open")]],
    ["published tables", [rotationRow("published")]],
    ["an ended rotation", [rotationRow("ended")]],
  ])("brings the group's hosting text with %s", async (_, rotations) => {
    const { client, calls } = stubClient({
      supper_rotations: [rowsOf(...rotations)],
      group_settings: [rowsOf({ supper_about_hosting: "One\n\nTwo" })],
    });
    expect((await readSupperClub(client, member, group, NOW)).aboutHosting).toBe("One\n\nTwo");
    const read = calls.find((c) => c.table === "group_settings")!;
    expect(read.select).toBe("supper_about_hosting");
    expect(read.filters).toContainEqual(["eq", "group_id", "g1"]);
  });

  it("fails rather than say there is no hosting text when it couldn't be read", async () => {
    const { client } = stubClient({ group_settings: [{ data: null, error: { code: "500" } }] });
    await expect(readSupperClub(client, member, group, NOW)).rejects.toBeInstanceOf(ReadError);
  });

  it("reads a published rotation inside the member's church, the link's row without its token", async () => {
    const { client, calls } = stubClient({
      supper_rotations: [rowsOf(rotationRow("published"))],
      supper_party_members: [rowsOf({ party_id: "p1", profile_id: "u1" })],
      supper_feed_tokens: [rowsOf({ profile_id: "u1" })],
      profiles: [rowsOf({ id: "u1", first_name: "Henry", last_name: "Mockingham", preferred_name: null, suffix: null, family_id: "f1", role: "member" })],
    });
    const read = await readSupperClub(client, member, group, NOW);
    expect(read.hasFeedLink).toBe(true);
    expect(read.tablePeople.map((p) => p.name)).toEqual(["Henry Mockingham"]);
    expect(everyCallInOrg(calls)).toBe(true);
    expect(calls.map((c) => c.select).join(" ")).not.toMatch(/email|\*/);
    const feed = calls.find((c) => c.table === "supper_feed_tokens")!;
    expect(feed.select).toBe("profile_id");
    expect(feed.filters).toContainEqual(["eq", "profile_id", "u1"]);
  });

  it("names a hidden person at a table, with no household to offer them by", async () => {
    const { client } = stubClient(
      {
        supper_rotations: [rowsOf(rotationRow("published"))],
        supper_party_members: [rowsOf({ party_id: "p1", profile_id: "u1" }, { party_id: "p2", profile_id: "h1" })],
        profiles: [rowsOf({ id: "u1", first_name: "Henry", last_name: "Mockingham", preferred_name: null, suffix: null, family_id: "f1", role: "member" })],
      },
      [hiddenPerson("h1", "Ruth", "Fixtureton")],
    );
    expect((await readSupperClub(client, member, group, NOW)).tablePeople).toEqual([
      { id: "u1", name: "Henry Mockingham", firstName: "Henry", familyId: "f1" },
      { id: "h1", name: "Ruth Fixtureton", firstName: "Ruth", familyId: null },
    ]);
  });

  it("leaves out a rotation whose status the app does not know", async () => {
    const { client } = stubClient({ supper_rotations: [rowsOf(rotationRow("archived"))] });
    expect((await readSupperClub(client, member, group, NOW)).rotation).toBeNull();
  });

  it("fails when the rotation's rows cannot be read", async () => {
    const { client } = stubClient({
      supper_rotations: [rowsOf(rotationRow("published"))],
      supper_parties: [{ data: null, error: { code: "500" } }],
    });
    await expect(readSupperClub(client, member, group, NOW)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("long lists", () => {
  const ids = Array.from({ length: 1001 }, (_, i) => `p${i}`);
  const orderOf = (statements: { table: string; filters: unknown[][] }[], table: string) =>
    statements.find((s) => s.table === table)!.filters.filter(([method]) => method === "order").map(([, column]) => column);

  it("reads every party member of a rotation past one page, in a unique order", async () => {
    const { client, statements } = pagingClient((s) =>
      ok(s.table === "supper_party_members" ? ids.map((profile_id) => ({ party_id: profile_id, profile_id })) : []),
    );
    const data = await loadRotationData(client, member, "r1");
    expect(data.members).toHaveLength(1001);
    expect(data.members[1000]).toEqual({ party_id: "p1000", profile_id: "p1000" });
    expect(orderOf(statements, "supper_party_members")).toEqual(["created_at", "party_id", "profile_id"]);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("offers every member of the group as a partner past one page, a part of the names at a time", async () => {
    const group = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
    const { client, statements } = pagingClient((s) => {
      if (s.table === "supper_rotations") {
        return ok([{ id: "r1", title: "Winter suppers", status: "open", format: "same_table_rotating", signup_closes_on: "2099-01-01", previous_rotation_id: null, bring_list_enabled: false }]);
      }
      if (s.table === "group_members") return ok(ids.map((profile_id) => ({ profile_id })));
      const asked = s.filters.find(([method]) => method === "in")?.[2] as string[] | undefined;
      if (s.table !== "profiles" || !asked) return ok([]);
      return ok(asked.map((id) => ({ id, first_name: "Ava", last_name: id, preferred_name: null, suffix: null, family_id: null, role: "member" })));
    });
    const read = await readSupperClub(client, member, group, NOW);
    expect(read.groupPeople).toHaveLength(1001);
    expect(orderOf(statements, "group_members")).toEqual(["profile_id"]);
    const asked = statements.flatMap((s) => (s.table === "profiles" ? s.filters.filter(([method]) => method === "in") : []));
    expect(Math.max(...asked.map(([, , chunk]) => (chunk as string[]).length))).toBe(100);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });
});
