import { leaderCandidates, leadersOf } from "@/shared/groupLeaders";
import { STORED_MEMBER_ROLES } from "@/shared/roles";

import { ReadError } from "./backend";
import { addGroupLeader, readChurchGroup, readChurchGroups, readLeaderRoster, removeGroupLeader } from "./churchAdminGroups";
import { failed, has, ok, recordingClient } from "./recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const name = (first: string, last: string) => ({ first_name: first, last_name: last, preferred_name: null, suffix: null });

describe("readChurchGroups", () => {
  it("reads every group in the viewer's church with its count and leaders, as the web's list does", async () => {
    const { client, statements } = recordingClient(() =>
      ok([
        { id: "g1", name: "Group A", description: "Tuesdays", members: [{ count: 3 }], leaders: [{ profiles: name("Zoe", "West") }, { profiles: [name("Ann", "Lee")] }] },
        { id: "g2", name: "Group B", description: null, members: [], leaders: [] },
      ]),
    );
    expect(await readChurchGroups(client, viewer)).toEqual([
      { id: "g1", name: "Group A", description: "Tuesdays", memberCount: 3, leaderNames: ["Ann Lee", "Zoe West"] },
      { id: "g2", name: "Group B", description: null, memberCount: 0, leaderNames: [] },
    ]);
    const [read] = statements;
    expect(read.table).toBe("groups");
    expect(read.columns).toBe(
      "id, name, description, members:group_members(count), leaders:group_members(profiles(first_name, last_name, preferred_name, suffix))",
    );
    expect(has(read, "eq", "org_id", "o1")).toBe(true);
    expect(has(read, "eq", "leaders.role", "leader")).toBe(true);
    expect(has(read, "order", "name", { ascending: true })).toBe(true);
    expect(has(read, "order", "id")).toBe(true);
    expect(has(read, "range", 0, 999)).toBe(true);
  });

  it("throws a logged read error rather than show an empty church", async () => {
    const { client } = recordingClient(() => failed());
    await expect(readChurchGroups(client, viewer)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readChurchGroup", () => {
  it("lists the group's people, leaders first, then by name", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "groups"
        ? ok({ id: "g1", name: "Group A", description: null })
        : ok([
            { role: "member", profile_id: "p2", profiles: name("Bea", "Cole") },
            { role: "member", profile_id: "p3", profiles: name("Al", "Dunn") },
            { role: "leader", profile_id: "p1", profiles: name("Zoe", "West") },
          ]),
    );
    const group = await readChurchGroup(client, viewer, "g1");
    expect(group?.people).toEqual([
      { id: "p1", name: "Zoe West", leader: true },
      { id: "p3", name: "Al Dunn", leader: false },
      { id: "p2", name: "Bea Cole", leader: false },
    ]);
    const groups = statements.find((s) => s.table === "groups")!;
    expect(has(groups, "eq", "org_id", "o1")).toBe(true);
    expect(has(groups, "eq", "id", "g1")).toBe(true);
    const members = statements.find((s) => s.table === "group_members")!;
    expect(has(members, "eq", "org_id", "o1")).toBe(true);
    expect(has(members, "eq", "group_id", "g1")).toBe(true);
    expect(members.filters.some(([key]) => key === "range")).toBe(true);
  });

  it("is null for a group the church doesn't have", async () => {
    const { client } = recordingClient((s) => (s.table === "groups" ? ok(null) : ok([])));
    expect(await readChurchGroup(client, viewer, "g9")).toBeNull();
  });
});

describe("readLeaderRoster", () => {
  it("reads the group's roles and the approved people with a sign-in, in the viewer's church", async () => {
    const { client, statements } = recordingClient((s) =>
      s.table === "group_members"
        ? ok([{ profile_id: "p1", role: "leader" }, { profile_id: "p2", role: "member" }])
        : ok([{ id: "p2", ...name("Bea", "Cole") }, { id: "p1", ...name("Zoe", "West") }]),
    );
    const roster = await readLeaderRoster(client, viewer, "g1");
    expect(roster.people.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(roster.roles.get("p1")).toBe("leader");
    expect(roster.roles.get("p2")).toBe("member");
    const people = statements.find((s) => s.table === "profiles")!;
    expect(people.columns).toBe("id, first_name, last_name, preferred_name, suffix");
    expect(has(people, "eq", "has_login", true)).toBe(true);
    expect(has(people, "in", "role", STORED_MEMBER_ROLES)).toBe(true);
    for (const s of statements) expect(has(s, "eq", "org_id", "o1")).toBe(true);
  });

  it("keeps a current leader who no longer qualifies, so they can be replaced, but offers no one else", async () => {
    const { client } = recordingClient((s) =>
      s.table === "group_members"
        ? ok([
            { profile_id: "p1", role: "leader", profiles: { id: "p1", ...name("Zoe", "West") } },
            { profile_id: "p9", role: "member", profiles: { id: "p9", ...name("Pat", "Pending") } },
            { profile_id: "p2", role: "leader", profiles: [{ id: "p2", ...name("Bea", "Cole") }] },
          ])
        : ok([{ id: "p2", ...name("Bea", "Cole") }]),
    );
    const roster = await readLeaderRoster(client, viewer, "g1");
    expect(roster.people.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(leadersOf(roster).map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(leaderCandidates(roster, "")).toEqual([]);
  });

  it("fails as a whole when either read fails", async () => {
    const { client } = recordingClient((s) => (s.table === "profiles" ? failed() : ok([])));
    await expect(readLeaderRoster(client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("addGroupLeader", () => {
  it("promotes a member in place and checks a row changed", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "m1" }]));
    expect(await addGroupLeader(client, viewer, "g1", "p2", true)).toEqual({ ok: true });
    const [write] = statements;
    expect(write.op).toBe("update");
    expect(write.values).toEqual({ role: "leader" });
    expect(write.columns).toBe("id");
    expect(has(write, "eq", "org_id", "o1")).toBe(true);
    expect(has(write, "eq", "group_id", "g1")).toBe(true);
    expect(has(write, "eq", "profile_id", "p2")).toBe(true);
  });

  it("treats a promotion that matched no row as a refusal", async () => {
    const { client } = recordingClient(() => ok([]));
    expect(await addGroupLeader(client, viewer, "g1", "p2", true)).toEqual({
      ok: false,
      message: "Couldn't make them a leader. Reload the page and try again.",
    });
  });

  it("adds someone outside the group as a leader, in the viewer's church", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "m2" }]));
    expect(await addGroupLeader(client, viewer, "g1", "p3", false)).toEqual({ ok: true });
    expect(statements[0].op).toBe("insert");
    expect(statements[0].values).toEqual({ org_id: "o1", group_id: "g1", profile_id: "p3", role: "leader", added_by: "me" });
  });

  it("says when they joined a moment ago, and fails an insert that returned nothing", async () => {
    const taken = recordingClient(() => failed("23505"));
    expect(await addGroupLeader(taken.client, viewer, "g1", "p3", false)).toEqual({
      ok: false,
      message: "They joined this group a moment ago. Reload the page and try again.",
    });
    const empty = recordingClient(() => ok([]));
    expect(await addGroupLeader(empty.client, viewer, "g1", "p3", false)).toEqual({
      ok: false,
      message: "Couldn't add them as a leader. Reload the page and try again.",
    });
  });
});

describe("removeGroupLeader", () => {
  it("steps a leader down to member and checks a row changed", async () => {
    const { client, statements } = recordingClient(() => ok([{ id: "m1" }]));
    expect(await removeGroupLeader(client, viewer, "g1", "p1")).toEqual({ ok: true });
    expect(statements[0].values).toEqual({ role: "member" });
    expect(has(statements[0], "eq", "role", "leader")).toBe(true);
    expect(has(statements[0], "eq", "org_id", "o1")).toBe(true);
  });

  it("gives the web's message when the group would have no leader, and fails a write that matched nothing", async () => {
    const last = recordingClient(() => failed("GL001"));
    expect(await removeGroupLeader(last.client, viewer, "g1", "p1")).toEqual({ ok: false, message: "A group needs at least one leader." });
    const none = recordingClient(() => ok([]));
    expect(await removeGroupLeader(none.client, viewer, "g1", "p1")).toEqual({
      ok: false,
      message: "Couldn't remove them as a leader. Reload the page and try again.",
    });
  });
});
