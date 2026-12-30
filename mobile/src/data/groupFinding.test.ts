import { ReadError } from "./backend";
import { addGroup, findAGroup, joinGroup, leaderChoices, requestGroup } from "./groupFinding";
import { failed, has, ok, recordingClient, type Result, type Statement } from "./recordingClient";
import type { Viewer } from "./types";

const viewer = (role: Viewer["role"] = "member"): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role,
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
});

const GROUP = {
  id: "g3",
  name: "Group C",
  description: "Meets Sunday afternoons.",
  member_count: 5,
  is_private: false,
  join_policy: "approval",
  viewer_role: null,
  request_status: "pending",
  color: null,
};

/** Answers each table or RPC by name; anything unlisted reads as empty. */
const answers = (byName: Record<string, Result>) => (statement: Statement) => byName[statement.table] ?? ok([]);

describe("findAGroup", () => {
  const settings = (group_discovery: boolean, group_creation_policy: unknown) =>
    ok({ group_discovery, group_creation_policy });

  it("reads the church's settings, the groups to find and the member's own waiting requests", async () => {
    const { client, statements } = recordingClient(
      answers({
        organizations: settings(true, "approval"),
        discoverable_groups: ok([GROUP]),
        group_requests: ok([{ id: "r1", name: "Men's Breakfast" }]),
      }),
    );
    await expect(findAGroup(client, viewer())).resolves.toEqual({
      discoveryOn: true,
      creation: { kind: "request", label: "Request a group" },
      groups: [{ ...GROUP, join_policy: "approval", request_status: "pending" }],
      pendingRequests: [{ id: "r1", name: "Men's Breakfast" }],
    });
    const [org, , requests] = statements;
    expect(has(org, "eq", "id", "o1")).toBe(true);
    expect(requests.table).toBe("group_requests");
    expect(has(requests, "eq", "org_id", "o1")).toBe(true);
    expect(has(requests, "eq", "requested_by", "u1")).toBe(true);
    expect(has(requests, "eq", "status", "pending")).toBe(true);
  });

  it.each<[unknown, Viewer["role"], string | null]>([
    ["open", "member", "Add a group"],
    ["approval", "member", "Request a group"],
    ["admins", "member", null],
    ["admins", "admin", "Add a group"],
    ["something new", "member", "Request a group"],
  ])("with the church's setting %p offers a %s %p", async (policy, role, label) => {
    const { client, statements } = recordingClient(answers({ organizations: settings(true, policy) }));
    const found = await findAGroup(client, viewer(role));
    expect(found.creation?.label ?? null).toBe(label);
    // A request outlives the setting it was sent under; only a church admin has none to list.
    expect(statements.some((s) => s.table === "group_requests")).toBe(role !== "admin");
  });

  it("still lists a member's waiting request after the church stops taking requests", async () => {
    const { client } = recordingClient(
      answers({ organizations: settings(true, "admins"), group_requests: ok([{ id: "r1", name: "Men's Breakfast" }]) }),
    );
    await expect(findAGroup(client, viewer())).resolves.toMatchObject({
      creation: null,
      pendingRequests: [{ id: "r1", name: "Men's Breakfast" }],
    });
  });

  it("lists no groups, and asks for none, when the church doesn't list them", async () => {
    const { client, statements } = recordingClient(answers({ organizations: settings(false, "open") }));
    await expect(findAGroup(client, viewer())).resolves.toMatchObject({ discoveryOn: false, groups: [] });
    expect(statements.some((s) => s.op === "rpc")).toBe(false);
  });

  it("fails when the settings or the groups can't be read, and when the church's row is missing", async () => {
    const unreadable: Record<string, Result>[] = [
      { organizations: failed() },
      { organizations: ok(null) },
      { organizations: settings(true, "open"), discoverable_groups: failed() },
    ];
    for (const byName of unreadable) {
      await expect(findAGroup(recordingClient(answers(byName)).client, viewer())).rejects.toBeInstanceOf(ReadError);
    }
  });

  it("still lists the groups when the member's requests can't be read", async () => {
    const { client } = recordingClient(
      answers({ organizations: settings(true, "approval"), discoverable_groups: ok([GROUP]), group_requests: failed() }),
    );
    await expect(findAGroup(client, viewer())).resolves.toMatchObject({ groups: [{ id: "g3" }], pendingRequests: [], unreadParts: ["pendingRequests"] });
  });
});

describe("joinGroup", () => {
  it("reports whether join_group() joined the member or filed a request", async () => {
    const joined = recordingClient(() => ok("joined"));
    await expect(joinGroup(joined.client, "g4")).resolves.toEqual({ ok: true, outcome: "joined" });
    expect(joined.statements).toEqual([{ table: "join_group", op: "rpc", values: { _group_id: "g4" }, filters: [] }]);
    await expect(joinGroup(recordingClient(() => ok("requested")).client, "g3")).resolves.toEqual({
      ok: true,
      outcome: "requested",
    });
  });

  it.each([
    ["GJ001", "This group isn't open to join."],
    ["GJ002", "Your account can't join groups yet."],
    ["GJ003", "You're already in this group."],
    ["XX000", "Couldn't update your membership. Try again."],
  ])("turns %s into the web's sentence", async (code, message) => {
    await expect(joinGroup(recordingClient(() => failed(code)).client, "g3")).resolves.toEqual({ ok: false, message });
  });
});

describe("addGroup", () => {
  const group = { name: "Men's Breakfast", description: "Saturdays, 8:00 am" };

  it("adds the group with the member as its leader, sending no leader for someone who isn't a church admin", async () => {
    const { client, statements } = recordingClient(() => ok("g9"));
    await expect(addGroup(client, viewer(), group, "u2")).resolves.toEqual({ ok: true, groupId: "g9", viewerIsLeader: true });
    expect(statements[0]).toMatchObject({
      table: "group_create",
      values: { _name: "Men's Breakfast", _description: "Saturdays, 8:00 am" },
    });
  });

  it("lets a church admin name someone else, who then leads a group the admin is not in", async () => {
    const { client, statements } = recordingClient(() => ok("g9"));
    await expect(addGroup(client, viewer("admin"), { name: "Choir", description: null }, "u2")).resolves.toEqual({
      ok: true,
      groupId: "g9",
      viewerIsLeader: false,
    });
    expect(statements[0].values).toEqual({ _name: "Choir", _leader_id: "u2" });
    await expect(addGroup(client, viewer("admin"), group, "u1")).resolves.toMatchObject({ viewerIsLeader: true });
  });

  it.each([
    ["GC001", "Your church does not let members add groups."],
    ["GC003", "That person is not an approved member of your church."],
    ["XX000", "Couldn't add the group. Try again."],
  ])("turns %s into the web's sentence", async (code, message) => {
    await expect(addGroup(recordingClient(() => failed(code)).client, viewer(), group, null)).resolves.toEqual({
      ok: false,
      message,
    });
  });

  it("fails when the database answers with no group", async () => {
    await expect(addGroup(recordingClient(() => ok(null)).client, viewer(), group, null)).resolves.toEqual({
      ok: false,
      message: "Couldn't add the group. Try again.",
    });
  });
});

describe("requestGroup", () => {
  const group = { name: "Men's Breakfast", description: null };

  it("files the request as the member and returns the row that was stored", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "r1", name: "Men's Breakfast" }]));
    await expect(requestGroup(client, viewer(), group)).resolves.toEqual({
      ok: true,
      request: { id: "r1", name: "Men's Breakfast" },
    });
    expect(statements).toEqual([
      {
        table: "group_requests",
        op: "insert",
        values: { org_id: "o1", requested_by: "u1", name: "Men's Breakfast", description: null },
        columns: "id, name",
        filters: [],
      },
    ]);
  });

  it("closes the form when the church has stopped taking requests", async () => {
    await expect(requestGroup(recordingClient(() => failed("42501")).client, viewer(), group)).resolves.toEqual({
      ok: false,
      message: "Your church no longer takes group requests.",
      closed: true,
    });
  });

  it.each<[Result, string]>([
    [failed("23505"), "You already asked for a group with this name."],
    [failed(), "Couldn't send the request. Try again."],
    // A refused insert can report no error and no row.
    [ok([]), "Couldn't send the request. Try again."],
  ])("answers %p with %p", async (result, message) => {
    await expect(requestGroup(recordingClient(() => result).client, viewer(), group)).resolves.toEqual({
      ok: false,
      message,
    });
  });
});

describe("leaderChoices", () => {
  it("reads nothing for someone who isn't a church admin", async () => {
    const { client, statements } = recordingClient(() => ok([]));
    await expect(leaderChoices(client, viewer())).resolves.toEqual([]);
    expect(statements).toEqual([]);
  });

  it("lists the church's approved people by name, reading named columns only", async () => {
    const { client, statements } = recordingClient(() =>
      ok([{ id: "u2", first_name: "Robert", last_name: "Fakeworth", preferred_name: "Bob", suffix: null }]),
    );
    await expect(leaderChoices(client, viewer("admin"))).resolves.toEqual([{ id: "u2", name: "Bob Fakeworth" }]);
    expect(statements[0].columns).toBe("id, first_name, last_name, preferred_name, suffix");
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
    expect(has(statements[0], "neq", "role", "pending")).toBe(true);
  });

  it("reads a page at a time, ordered by id last, until a page comes back short", async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `u${from + i}`,
        first_name: "Ava",
        last_name: "Sampleton",
        preferred_name: null,
        suffix: null,
      }));
    const { client, statements } = recordingClient((statement) =>
      ok(has(statement, "range", 0, 499) ? page(0, 500) : page(500, 2)),
    );
    await expect(leaderChoices(client, viewer("admin"))).resolves.toHaveLength(502);
    expect(statements).toHaveLength(2);
    expect(has(statements[1], "range", 500, 999)).toBe(true);
    expect(statements[0].filters.filter((f) => f[0] === "order").map((f) => f[1])).toEqual(["last_name", "first_name", "id"]);
  });

  it("fails when the list can't be read", async () => {
    await expect(leaderChoices(recordingClient(() => failed()).client, viewer("admin"))).rejects.toBeInstanceOf(ReadError);
  });
});
