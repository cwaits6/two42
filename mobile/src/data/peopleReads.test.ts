import {
  readGroupDates,
  readGroupLabels,
  readGroupToDo,
  readInviteLinks,
  readJoinRequests,
  readMemberAdmin,
  readOwnMemberSince,
} from "./peopleReads";
import { failed, has, ok, pagingClient, type Statement } from "./recordingClient";
import { hiddenPerson } from "./testing/hiddenPeopleRpc";
import type { GroupMembership, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const group = (isLeader: boolean): GroupMembership => ({ groupId: "g1", name: "Group A", isLeader, permissions: [], color: "#B85C38" });

function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: viewer.timeZone }).format(new Date());
}
function daysFrom(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const team = (id: string, name: string, dateTo: string | null) => ({
  team_id: id,
  schedule: "set",
  window_weeks: 8,
  date_from: null,
  date_to: dateTo,
  teams: { name },
});

describe("readGroupToDo", () => {
  // Requests to join two teams, oldest first as the server lists them; the teams come back in their own order.
  const WAITING = [
    { request_id: "r1", team_id: "t2", profile_id: "p1", asked_at: "2026-11-01T15:00:00Z" },
    { request_id: "r2", team_id: "t1", profile_id: "p2", asked_at: "2026-11-02T15:00:00Z" },
    { request_id: "r3", team_id: "t2", profile_id: "p3", asked_at: "2026-11-03T15:00:00Z" },
  ];
  const NAMES = [
    { id: "t1", name: "Greeters" },
    { id: "t2", name: "Ushers" },
  ];

  it("lists a leader's requests, teams running out of dates and drafts, as the web does", async () => {
    const soon = daysFrom(today(), 3);
    const { client, statements } = pagingClient((s: Statement) => {
      if (s.table === "team_join_requests_waiting") return ok(WAITING);
      if (s.table === "teams") return ok(NAMES);
      if (s.table === "serving_team_settings") return ok([team("t1", "Greeters", soon)]);
      if (s.table === "serving_signups") return ok([]);
      if (s.table === "group_join_requests") return { data: null, error: null, count: 2 } as never;
      if (s.table === "announcements") return ok([{ id: "a1", title: "Picnic" }]);
      return ok([]);
    });
    const rows = await readGroupToDo(client, viewer, group(true));
    expect(rows.map((r) => r.title)).toEqual([
      "2 people asked to join",
      "1 person asked to join Greeters",
      "2 people asked to join Ushers",
      "Greeters needs more dates",
      expect.stringMatching(/^Greeters has \d+ open dates?$/),
      "1 announcement to publish",
    ]);
    expect(rows.at(-1)).toMatchObject({ kind: "announcement", draftId: "a1" });
    expect(rows[1]).toMatchObject({ kind: "team-request", key: "team-request-t1", detail: "Approve or decline", href: "/g/g1/serving/t1" });
    // The function resolves the church from the caller's own profile; every table read names it.
    for (const s of statements.filter((x) => x.op !== "rpc")) expect(has(s, "eq", "org_id", "o1")).toBe(true);
    expect(statements.find((s) => s.op === "rpc")).toMatchObject({ table: "team_join_requests_waiting", values: { _group_id: "g1" } });
    const names = statements.find((s) => s.table === "teams")!;
    expect(names.columns).toBe("id, name");
    expect(has(names, "eq", "group_id", "g1")).toBe(true);
    expect(has(names, "in", "id", ["t2", "t1"])).toBe(true);
    const drafts = statements.find((s) => s.table === "announcements")!;
    expect(has(drafts, "eq", "is_published", false)).toBe(true);
  });

  it("names no draft when more than one waits, so none is hidden", async () => {
    const { client } = pagingClient((s) => {
      if (s.table === "group_join_requests") return { data: null, error: null, count: 0 } as never;
      return ok(s.table === "announcements" ? [{ id: "a2", title: "Retreat" }, { id: "a1", title: "Picnic" }] : []);
    });
    const rows = await readGroupToDo(client, viewer, group(true));
    expect(rows).toEqual([expect.objectContaining({ title: "2 announcements to publish", detail: "Retreat" })]);
    expect(rows[0]).not.toHaveProperty("draftId");
  });

  it("fails a leader's list when any of its reads fails", async () => {
    const { client } = pagingClient((s) => (s.table === "announcements" ? failed() : ok([])));
    await expect(readGroupToDo(client, viewer, group(true))).rejects.toMatchObject({ reference: "TESTREF1" });
  });

  it("gives a team lead only their set-date teams running out of dates", async () => {
    const soon = daysFrom(today(), 5);
    const { client, statements } = pagingClient((s) => {
      if (s.op === "rpc") return ok([]);
      if (s.table === "team_members") return ok([{ team_id: "t1", is_leader: true }, { team_id: "t2", is_leader: false }]);
      return ok([team("t1", "Greeters", soon), team("t2", "Ushers", soon), team("t3", "Cooks", daysFrom(today(), 30))]);
    });
    const rows = await readGroupToDo(client, viewer, group(false));
    expect(rows.map((r) => r.title)).toEqual(["Greeters needs more dates"]);
    expect(statements.some((s) => s.table === "group_join_requests" || s.table === "announcements")).toBe(false);
  });

  it("gives someone who leads no team an empty list, even when the teams can't be read", async () => {
    const { client, statements } = pagingClient((s) => (s.table === "team_members" || s.op === "rpc" ? ok([]) : failed()));
    await expect(readGroupToDo(client, viewer, group(false))).resolves.toEqual([]);
    // With nothing waiting no team's name is read.
    expect(statements.some((s) => s.table === "teams")).toBe(false);
  });

  it("gives anyone the requests the server says they can answer, ahead of their teams running out of dates", async () => {
    const soon = daysFrom(today(), 5);
    const { client } = pagingClient((s) => {
      if (s.table === "team_join_requests_waiting") return ok([WAITING[1]]);
      if (s.table === "teams") return ok([NAMES[0]]);
      if (s.table === "team_members") return ok([{ team_id: "t1", is_leader: true }]);
      return ok([team("t1", "Greeters", soon)]);
    });
    const rows = await readGroupToDo(client, viewer, group(false));
    expect(rows.map((r) => r.title)).toEqual(["1 person asked to join Greeters", "Greeters needs more dates"]);
  });

  it("gives someone with Manage teams who leads no team their requests", async () => {
    const { client } = pagingClient((s) => {
      if (s.table === "team_join_requests_waiting") return ok([WAITING[0], WAITING[2]]);
      if (s.table === "teams") return ok([NAMES[1]]);
      return ok([]);
    });
    const rows = await readGroupToDo(client, viewer, group(false));
    expect(rows.map((r) => [r.title, r.detail])).toEqual([["2 people asked to join Ushers", "Approve or decline"]]);
  });

  it("fails the list when the requests or their teams can't be read", async () => {
    const noRequests = pagingClient((s) => (s.op === "rpc" ? failed() : ok([])));
    await expect(readGroupToDo(noRequests.client, viewer, group(false))).rejects.toMatchObject({ reference: "TESTREF1" });
    const noNames = pagingClient((s) => (s.op === "rpc" ? ok(WAITING) : s.table === "teams" ? failed() : ok([])));
    await expect(readGroupToDo(noNames.client, viewer, group(false))).rejects.toMatchObject({ reference: "TESTREF1" });
  });
});

describe("readJoinRequests", () => {
  it("reads the RPC the web reads and words the empty list by the join policy", async () => {
    const { client, statements } = pagingClient((s) => (s.op === "rpc" ? ok([]) : ok({ join_policy: "open" })));
    await expect(readJoinRequests(client, viewer, "g1")).resolves.toEqual({
      requests: [],
      newPeople: [],
      emptyText: "Requests are approved automatically while anyone can join.",
    });
    expect(statements[0]).toMatchObject({ op: "rpc", table: "pending_group_join_requests", values: { _group_id: "g1" } });
    expect(statements[1]).toMatchObject({ op: "rpc", table: "pending_group_access_requests", values: { _group_id: "g1" } });
  });

  it("still shows the requests when the policy can't be read", async () => {
    const row = { id: "r1", created_at: "2026-12-01T00:00:00Z", first_name: "A", last_name: "B", preferred_name: null, suffix: null, email: null };
    const newcomer = { id: "a1", created_at: "2026-12-02T00:00:00Z", name: "C D", email: "c@example.test" };
    const { client } = pagingClient((s) =>
      s.op !== "rpc" ? failed() : s.table === "pending_group_access_requests" ? ok([newcomer]) : ok([row]),
    );
    await expect(readJoinRequests(client, viewer, "g1")).resolves.toEqual({
      requests: [row],
      newPeople: [newcomer],
      emptyText: "No pending requests.",
      unreadParts: ["emptyText"],
    });
  });

  it("fails when the requests can't be read", async () => {
    const { client } = pagingClient(() => failed());
    await expect(readJoinRequests(client, viewer, "g1")).rejects.toMatchObject({ reference: "TESTREF1" });
  });
});

describe("readInviteLinks", () => {
  it("counts each link's uses and names who made it", async () => {
    const invite = { id: "i1", token: "t1", created_by: "p1", created_at: "x", expires_at: null, max_uses: null, revoked_at: null };
    const { client, statements } = pagingClient((s) => {
      if (s.table === "group_invites") return ok([invite, { ...invite, id: "i2", created_by: "p2" }]);
      if (s.table === "group_invite_uses") return ok([{ invite_id: "i1" }, { invite_id: "i1" }]);
      return ok([{ id: "p1", first_name: "Zoe", last_name: "D", preferred_name: null, suffix: null }]);
    });
    const links = await readInviteLinks(client, viewer, "g1");
    expect(links.map((l) => [l.id, l.uses, l.creator?.first_name ?? null])).toEqual([
      ["i1", 2, "Zoe"],
      ["i2", 0, null],
    ]);
    expect(statements.map((s) => s.table)).not.toContain("profiles");
  });

  it("names a hidden person who made a link, and keeps the links when hidden people can't be read", async () => {
    const invite = { id: "i1", token: "t1", created_by: "h1", created_at: "x", expires_at: null, max_uses: null, revoked_at: null };
    const answer = (s: Statement) => ok(s.table === "group_invites" ? [invite] : []);
    const named = await readInviteLinks(pagingClient(answer, [hiddenPerson("h1", "Ruth", "Fixtureton")]).client, viewer, "g1");
    expect(named[0].creator).toEqual({ first_name: "Ruth", last_name: "Fixtureton", preferred_name: null, suffix: null });
    const unread = await readInviteLinks(pagingClient(answer, failed()).client, viewer, "g1");
    expect(unread).toEqual([expect.objectContaining({ creator: null, unreadParts: ["creator"] })]);
  });
});

describe("readGroupLabels", () => {
  it("counts each label's members", async () => {
    const { client } = pagingClient((s) =>
      s.table === "group_labels" ? ok([{ id: "l1", name: "Men", color: null }]) : ok([{ label_id: "l1" }, { label_id: "l1" }]),
    );
    await expect(readGroupLabels(client, viewer, "g1")).resolves.toEqual([{ id: "l1", name: "Men", color: null, members: 2 }]);
  });
});

describe("readMemberAdmin", () => {
  it("reads roles, labels per person and who has no account", async () => {
    const { client } = pagingClient((s) => {
      if (s.table === "group_members") return ok([{ id: "m1", profile_id: "p1", role: "leader" }, { id: "m2", profile_id: "p2", role: "member" }]);
      if (s.table === "group_labels") return ok([{ id: "l1", name: "Men", color: null }]);
      if (s.table === "group_member_labels") return ok([{ group_member_id: "m2", label_id: "l1" }]);
      return ok([{ id: "p2" }]);
    });
    await expect(readMemberAdmin(client, viewer, "g1")).resolves.toEqual({
      memberships: [
        { id: "m1", profileId: "p1", role: "leader" },
        { id: "m2", profileId: "p2", role: "member" },
      ],
      labels: [{ id: "l1", name: "Men", color: null }],
      applied: { p2: ["l1"] },
      noAccount: ["p2"],
    });
  });

  it("counts a hidden person without an account, so a leader keeps their controls", async () => {
    const { client } = pagingClient(() => ok([]), [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill", { has_login: false }),
    ]);
    expect((await readMemberAdmin(client, viewer, "g1")).noAccount).toEqual(["h2"]);
  });
});

describe("Member since reads", () => {
  it("reads one group's dates through the function, keyed by person", async () => {
    const row = { profile_id: "p1", since_year: 2015, since_month: 9, since_day: null, since_origin: "set", changed_by: "p2", joined_year: 2026, joined_month: 10 };
    const bare = { profile_id: "p3", since_year: null, since_month: null, since_day: null, since_origin: null, changed_by: null, joined_year: null, joined_month: null };
    const { client, statements } = pagingClient(() => ok([row, bare]));
    await expect(readGroupDates(client, "g1")).resolves.toEqual({
      p1: { since: { year: 2015, month: 9, day: null }, origin: "set", changedBy: "p2", joined: { year: 2026, month: 10 } },
      p3: { since: null, origin: null, changedBy: null, joined: null },
    });
    expect(statements[0]).toMatchObject({ op: "rpc", table: "group_member_dates", values: { _group_id: "g1" } });
    expect(has(statements[0], "order", "profile_id")).toBe(true);
  });

  it("reads the viewer's own dates by group, null where there is none", async () => {
    const { client, statements } = pagingClient(() =>
      ok([
        { group_id: "g1", since_year: 2015, since_month: 9, since_day: 4 },
        { group_id: "g2", since_year: null, since_month: null, since_day: null },
      ]),
    );
    await expect(readOwnMemberSince(client)).resolves.toEqual({ g1: { year: 2015, month: 9, day: 4 }, g2: null });
    expect(statements[0]).toMatchObject({ op: "rpc", table: "own_member_since" });
  });

  it("fails the read when the function does", async () => {
    const { client } = pagingClient(() => failed("XX000"));
    await expect(readGroupDates(client, "g1")).rejects.toBeTruthy();
    await expect(readOwnMemberSince(client)).rejects.toBeTruthy();
  });
});
