import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import type { HiddenPerson } from "./hiddenPeople";
import { readEmailReach, readTeamNote, readPermissionTeamIds, readPrayerTeamId, readServingStats, readTeamChat, readTeamRequests, readTeamRequestsOpen, readTeamRoster, readTeamsAdmin, servingTally } from "./servingTeamReads";
import { answerRequest, askToJoin, cancelRequest, setTeamRequests, deleteTeam, emailTeam, moveTeam, saveLinkMode, saveTeam, saveTeamSettings, setTeamChat, setTeamLead, setTeamMember } from "./servingTeamWrites";
import { HIDDEN_RPC, hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { GroupMembership, Viewer } from "./types";

type Result = { data: unknown; error: unknown; status?: number };
type Call = { table: string; select: string; filters: [method: string, ...args: unknown[]][] };

const ok = (data: unknown): Result => ({ data, error: null, status: 200 });
const failed: Result = { data: null, error: { message: "boom" }, status: 500 };

/** A client that answers each table's queries in the order given, recording what each one asked. */
function stubClient(results: Record<string, Result[]>, rpc?: Result, hidden?: HiddenPerson[] | Result) {
  const calls: Call[] = [];
  const left: Record<string, Result[]> = Object.fromEntries(Object.entries(results).map(([t, r]) => [t, [...r]]));
  const query = (call: Call): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === "then") {
            return (resolve: (r: Result) => void) => resolve(left[call.table]?.shift() ?? ok(null));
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
    rpc: jest.fn((name: string) => {
      if (name === HIDDEN_RPC) return hiddenRpc(hidden);
      // A list read, ordered and paged like a table's.
      if (name === "team_couple_households") return query({ table: name, select: "", filters: [] });
      if (name !== "team_join_requests_waiting") return Promise.resolve(rpc ?? ok(null));
      // Filtered and paged as the API would.
      let rows = ((rpc ?? ok([])).data ?? []) as { team_id: string }[];
      let page: unknown[] = [];
      const read = {
        eq: (_: string, team: string) => ((rows = rows.filter((r) => r.team_id === team)), read),
        order: () => read,
        range: (from: number, to: number) => ((page = rows.slice(from, to + 1)), read),
        then: (resolve: (r: Result) => void) => resolve(rpc?.error ? rpc : ok(page)),
      };
      return read;
    }),
    auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const profile = (id: string, first: string, over: Record<string, unknown> = {}) => ({
  id,
  role: "member",
  first_name: first,
  last_name: "Sampleton",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  family_id: null,
  relationship: "primary",
  has_login: true,
  ...over,
});

const scopedToOrg = (calls: Call[]) => calls.every((c) => c.filters.some(([m, col, v]) => m === "eq" && col === "org_id" && v === "o1"));

describe("readTeamRoster", () => {
  it("lists team leads first, leaves pending people out, counts hidden ones, and offers the rest of the group", async () => {
    const { client, calls } = stubClient({
      team_members: [
        ok([
          { is_leader: false, profiles: profile("p2", "Noah") },
          { is_leader: true, profiles: profile("p1", "Ava") },
          { is_leader: false, profiles: profile("p3", "Pat", { role: "pending" }) },
          { is_leader: false, profiles: null },
        ]),
      ],
      group_members: [
        ok([
          { profiles: profile("p1", "Ava") },
          { profiles: profile("p4", "Zed", { has_login: false }) },
          { profiles: profile("p5", "Bea") },
          { profiles: profile("p6", "Pending", { role: "pending" }) },
          { profiles: null },
        ]),
      ],
    });
    const read = await readTeamRoster(client, viewer, group, "t1");
    expect(read.members.map((m) => [m.id, m.is_leader])).toEqual([
      ["p1", true],
      ["p2", false],
    ]);
    expect(read.candidates.map((c) => [c.id, c.has_login])).toEqual([
      ["p5", true],
      ["p4", false],
    ]);
    expect(read.hiddenCount).toBe(1);
    expect(scopedToOrg(calls)).toBe(true);
    for (const call of calls) {
      expect(call.select).not.toMatch(/email|\*/);
    }
  });

  it("names the hidden people it can and counts only the rest, and offers one with no household", async () => {
    const onTeam = hiddenPerson("h1", "Ruth", "Fixtureton");
    const inGroup = hiddenPerson("h2", "Rita", "Quill", { has_login: false });
    const { client } = stubClient(
      {
        team_members: [
          ok([
            { is_leader: false, profile_id: "h1", profiles: null },
            { is_leader: false, profile_id: "gone", profiles: null },
          ]),
        ],
        group_members: [
          ok([
            { profile_id: "h1", profiles: null },
            { profile_id: "h2", profiles: null },
          ]),
        ],
      },
      undefined,
      [onTeam, inGroup],
    );
    const read = await readTeamRoster(client, viewer, group, "t1");
    expect(read.members.map((m) => m.id)).toEqual(["h1"]);
    expect(read.hiddenCount).toBe(1);
    expect(read.candidates).toEqual([
      {
        id: "h2",
        first_name: "Rita",
        last_name: "Quill",
        preferred_name: null,
        suffix: null,
        avatar_url: "stored/h2.jpg",
        family_id: null,
        relationship: null,
        has_login: false,
      },
    ]);
  });

  it("reads the households with a couple for the team", async () => {
    const { client } = stubClient({
      team_members: [ok([])],
      group_members: [ok([])],
      team_couple_households: [ok([{ family_id: "f1" }, { family_id: "f2" }])],
    });
    expect((await readTeamRoster(client, viewer, group, "t1")).coupleHouseholds).toEqual(["f1", "f2"]);
    expect(client.rpc).toHaveBeenCalledWith("team_couple_households", { _team_id: "t1" });
  });

  it("keeps the roster and names no household when the server can't say, as one without the function can't", async () => {
    const { client } = stubClient({
      team_members: [ok([{ is_leader: true, profiles: profile("p1", "Ava") }])],
      group_members: [ok([])],
      team_couple_households: [failed],
    });
    const read = await readTeamRoster(client, viewer, group, "t1");
    expect(read).toMatchObject({ coupleHouseholds: [], unreadParts: ["coupleHouseholds"] });
    expect(read.members.map((m) => m.id)).toEqual(["p1"]);
  });

  it("fails the read rather than showing an empty roster", async () => {
    const { client } = stubClient({ team_members: [failed], group_members: [ok([])] });
    await expect(readTeamRoster(client, viewer, group, "t1")).rejects.toBeInstanceOf(ReadError);
    const unnamed = stubClient({ team_members: [ok([])], group_members: [ok([])] }, undefined, failed);
    await expect(readTeamRoster(unnamed.client, viewer, group, "t1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readPrayerTeamId", () => {
  it("is null for a group without one, the team's id when it is set, and throws when it can't be read", async () => {
    expect(await readPrayerTeamId(stubClient({ group_settings: [ok(null)] }).client, viewer, group)).toBeNull();
    expect(
      await readPrayerTeamId(stubClient({ group_settings: [ok({ prayer_team_id: "t9" })], teams: [ok({ id: "t9" })] }).client, viewer, group),
    ).toBe("t9");
    await expect(readPrayerTeamId(stubClient({ group_settings: [failed] }).client, viewer, group)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readPermissionTeamIds", () => {
  it("lists each team of the group that gives permissions once, scoped to the church and the group", async () => {
    const { client, calls } = stubClient({
      team_permissions: [ok([{ team_id: "t1" }, { team_id: "t1" }, { team_id: "t2" }])],
    });
    expect(await readPermissionTeamIds(client, viewer, group)).toEqual(["t1", "t2"]);
    expect(scopedToOrg(calls)).toBe(true);
    expect(calls[0].filters).toContainEqual(["eq", "group_id", "g1"]);
  });

  it("fails rather than answer that no team gives permissions", async () => {
    await expect(readPermissionTeamIds(stubClient({ team_permissions: [failed] }).client, viewer, group)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readTeamsAdmin", () => {
  const team = (id: string, order: number) => ({ id, name: id, description: null, color: null, icon: null, is_serving_role: true, display_order: order });

  it("counts each team's members, keys settings by team and reads the serving email setting", async () => {
    const { client, calls } = stubClient({
      teams: [ok([team("t1", 0), team("t2", 1)])],
      group_settings: [ok({ prayer_team_id: null }), ok({ serving_link_mode: "login" })],
      team_members: [ok([{ team_id: "t2" }]), ok([{ team_id: "t1" }, { team_id: "t1" }, { team_id: "t2" }])],
      team_permissions: [ok([{ team_id: "t1", permission: "from_a_later_release" }, { team_id: "t2", permission: "calendar" }, { team_id: "t2", permission: "members" }])],
      serving_team_settings: [ok([{ team_id: "t1", enabled: true, reminder_days: null, schedule: "rolling", window_weeks: 8, date_from: null, date_to: null, extra_weeks: null, send_hour: null }])],
    });
    const read = await readTeamsAdmin(client, viewer, group);
    expect(read.counts).toEqual({ t1: 2, t2: 1 });
    expect(read.ledTeamIds).toEqual(["t2"]);
    expect(read.prayerTeamId).toBeNull();
    // A permission this app doesn't know still makes its team one only a leader seats people on.
    expect(read.permissionTeamIds).toEqual(["t1", "t2"]);
    expect(read.teamPermissions).toEqual({ t2: ["calendar", "members"] });
    expect(read.linkMode).toBe("login");
    expect(read.settings.t1).toMatchObject({ reminder_days: [4, 5], extra_weeks: 0, send_hour: null });
    expect(scopedToOrg(calls)).toBe(true);
  });

  it("keeps the prayer team unknown and the email setting unread when their reads fail", async () => {
    const { client } = stubClient({ teams: [ok([])], group_settings: [failed, failed], team_members: [ok([])], team_permissions: [failed] });
    const read = await readTeamsAdmin(client, viewer, group);
    expect(read.prayerTeamId).toBeUndefined();
    expect(read.permissionTeamIds).toBeUndefined();
    expect(read.teamPermissions).toBeUndefined();
    expect(read.linkMode).toBeNull();
    expect(read).not.toHaveProperty("unreadParts");
  });

  it("says so when the teams the viewer leads couldn't be read", async () => {
    const { client } = stubClient({ teams: [ok([])], group_settings: [ok(null), ok(null)], team_members: [failed] });
    expect(await readTeamsAdmin(client, viewer, group)).toMatchObject({ ledTeamIds: [], unreadParts: ["ledTeamIds"] });
  });

  it("takes a group with no stored setting as signed links", async () => {
    const { client } = stubClient({ teams: [ok([])], group_settings: [ok(null), ok(null)], team_members: [ok([])] });
    expect((await readTeamsAdmin(client, viewer, group)).linkMode).toBe("signed");
  });
});

describe("readEmailReach", () => {
  it("asks the server how many the open dates reach, and says nothing when it can't", async () => {
    const reached = stubClient({}, ok(3));
    expect(await readEmailReach(reached.client, "t1")).toBe(3);
    expect(reached.client.rpc).toHaveBeenCalledWith("serving_team_email_count", { _team_id: "t1" });
    expect(await readEmailReach(stubClient({}, failed).client, "t1")).toBeNull();
  });
});

describe("Who has served", () => {
  const attendee = (id: string, first: string) => ({ profile_id: id, profiles: { first_name: first, last_name: "Sampleton", preferred_name: null, suffix: null } });

  it("counts each attendee's turns by team, most first, then by name", () => {
    expect(
      servingTally([
        { team_id: "t1", serving_signup_attendees: [attendee("p1", "Ava"), attendee("p2", "Noah")] },
        { team_id: "t2", serving_signup_attendees: [attendee("p2", "Noah")] },
        { team_id: "t1", serving_signup_attendees: [{ profile_id: "p3", profiles: null }] },
      ]),
    ).toEqual([
      { profileId: "p2", name: "Noah Sampleton", counts: { t1: 1, t2: 1 }, total: 2 },
      { profileId: "p1", name: "Ava Sampleton", counts: { t1: 1 }, total: 1 },
    ]);
  });

  it("counts a hidden person's turns under their name", () => {
    const hidden = new Map([["h1", hiddenPerson("h1", "Ruth", "Fixtureton")]]);
    expect(servingTally([{ team_id: "t1", serving_signup_attendees: [{ profile_id: "h1", profiles: null }] }], hidden)).toEqual([
      { profileId: "h1", name: "Ruth Fixtureton", counts: { t1: 1 }, total: 1 },
    ]);
  });

  it("reads only the teams that let people sign up, within the range", async () => {
    const { client, calls } = stubClient({
      serving_team_settings: [ok([{ team_id: "t1", teams: { name: "Serving Team" } }])],
      serving_signups: [ok([])],
    });
    const read = await readServingStats(client, viewer, group, "2026-01-01", "2026-12-31");
    expect(read).toEqual({ teams: [{ team_id: "t1", name: "Serving Team" }], rows: [] });
    const signups = calls.find((c) => c.table === "serving_signups")!;
    expect(signups.filters).toEqual(
      expect.arrayContaining([
        ["gte", "service_date", "2026-01-01"],
        ["lte", "service_date", "2026-12-31"],
        ["order", "id"],
        ["range", 0, 999],
      ]),
    );
    expect(scopedToOrg(calls)).toBe(true);
  });

  it("pages the sign-ups so a long history counts every turn", async () => {
    const page = Array.from({ length: 1000 }, () => ({ team_id: "t1", serving_signup_attendees: [attendee("p1", "Ava")] }));
    const { client, calls } = stubClient({
      serving_team_settings: [ok([{ team_id: "t1", teams: { name: "Serving Team" } }])],
      serving_signups: [ok(page), ok([page[0]]), ok([])],
    });
    const read = await readServingStats(client, viewer, group, null, null);
    expect(read.rows).toEqual([{ profileId: "p1", name: "Ava Sampleton", counts: { t1: 1001 }, total: 1001 }]);
    // Two pages of rows, then the empty page that ends the read.
    expect(calls.filter((c) => c.table === "serving_signups")).toHaveLength(3);
  });

  it("names the hidden people it read", async () => {
    const { client } = stubClient(
      {
        serving_team_settings: [ok([{ team_id: "t1", teams: { name: "Greeters" } }])],
        serving_signups: [ok([{ id: "s1", team_id: "t1", serving_signup_attendees: [{ profile_id: "h1", profiles: null }] }]), ok([])],
      },
      undefined,
      [hiddenPerson("h1", "Ruth", "Fixtureton")],
    );
    const read = await readServingStats(client, viewer, group, null, null);
    expect(read.rows).toEqual([{ profileId: "h1", name: "Ruth Fixtureton", counts: { t1: 1 }, total: 1 }]);
  });
});

describe("roster writes", () => {
  const ava = { id: "p1", name: "Ava Sampleton" };
  const team = { id: "t1", name: "Serving Team" };

  it("adds and removes in the web's words", async () => {
    expect(await setTeamMember(stubClient({ team_members: [ok([{ profile_id: "p1" }])] }).client, ava, team, true)).toEqual({
      ok: true,
      message: "Added Ava Sampleton to Serving Team.",
    });
    expect(await setTeamMember(stubClient({ team_members: [ok([{ profile_id: "p1" }])] }).client, ava, team, false)).toEqual({
      ok: true,
      message: "Removed Ava Sampleton from Serving Team.",
    });
  });

  it("takes a write that touched no row as refused", async () => {
    expect(await setTeamMember(stubClient({ team_members: [ok([])] }).client, ava, team, false)).toEqual({
      ok: false,
      message: "Couldn't remove Ava Sampleton from Serving Team. Try again.",
    });
    expect(await setTeamLead(stubClient({ team_members: [ok([])] }).client, "t1", "p1", true)).toEqual({
      ok: false,
      message: "Couldn't change the team lead. Try again.",
    });
  });

  it("says someone is already on the team", async () => {
    const { client } = stubClient({ team_members: [{ data: null, error: { code: "23505" }, status: 409 }] });
    expect(await setTeamMember(client, ava, team, true)).toEqual({ ok: false, message: "Ava Sampleton is already on Serving Team." });
  });

  it("changes the lead on the one row", async () => {
    const { client, calls } = stubClient({ team_members: [ok([{ profile_id: "p1" }])] });
    expect(await setTeamLead(client, "t1", "p1", true)).toEqual({ ok: true, message: "" });
    expect(calls[0].filters).toEqual([
      ["update", { is_leader: true }],
      ["eq", "profile_id", "p1"],
      ["eq", "team_id", "t1"],
    ]);
  });
});

describe("team settings", () => {
  const input = {
    enabled: true,
    reminder_days: [4, 5],
    schedule: "rolling" as const,
    window_weeks: 6,
    date_from: "2026-01-04",
    date_to: "2026-02-01",
    extra_weeks: 1,
    send_hour: null,
  };

  it("saves the row the web dialog saves, dropping the dates for a rolling team", async () => {
    const { client, calls } = stubClient({ serving_team_settings: [ok([{ team_id: "t1" }])] });
    expect(await saveTeamSettings(client, viewer, "t1", input)).toEqual({ ok: true, message: "Team settings saved." });
    expect(calls[0].filters[0]).toEqual([
      "upsert",
      { team_id: "t1", enabled: true, reminder_days: [4, 5], schedule: "rolling", window_weeks: 6, date_from: null, date_to: null, extra_weeks: 1, send_hour: null, updated_by: "u1" },
    ]);
  });

  it("refuses a save that touched no row", async () => {
    expect(await saveTeamSettings(stubClient({ serving_team_settings: [ok([])] }).client, viewer, "t1", input)).toEqual({
      ok: false,
      message: "Couldn't save the team settings. Try again.",
    });
  });
});

describe("Team chat", () => {
  it("reads the team's switch, scoped to the church", async () => {
    const { client, calls } = stubClient({ teams: [ok({ chat_enabled: false })] });
    expect(await readTeamChat(client, viewer, "t1")).toBe(false);
    expect(calls[0]).toMatchObject({ table: "teams", select: "chat_enabled" });
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "id", "t1"]]));
  });

  it.each([["an error", failed], ["no row", ok(null)]])("fails rather than guess on %s", async (_, result) => {
    await expect(readTeamChat(stubClient({ teams: [result] }).client, viewer, "t1")).rejects.toBeInstanceOf(ReadError);
  });

  it("changes the switch through the server's function, never the teams table", async () => {
    const { client, calls } = stubClient({});
    expect(await setTeamChat(client, "t1", false)).toEqual({ ok: true, message: "" });
    expect(client.rpc).toHaveBeenCalledWith("team_chat_set", { _team_id: "t1", _on: false });
    expect(calls).toEqual([]);
  });

  it("says so when the server refuses the change", async () => {
    expect(await setTeamChat(stubClient({}, failed).client, "t1", true)).toEqual({ ok: false, message: "Couldn’t change Team chat. Try again." });
  });
});

describe("People can ask to join", () => {
  it("reads the setting from the team's own row, inside the viewer's church", async () => {
    const { client, calls } = stubClient({ teams: [ok({ join_requests_open: true })] });
    await expect(readTeamRequestsOpen(client, viewer, "t1")).resolves.toBe(true);
    expect(calls[0].select).toBe("join_requests_open");
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "id", "t1"]]));
  });

  it("fails rather than answer off when the team can't be read", async () => {
    await expect(readTeamRequestsOpen(stubClient({ teams: [failed] }).client, viewer, "t1")).rejects.toBeInstanceOf(ReadError);
    await expect(readTeamRequestsOpen(stubClient({ teams: [ok(null)] }).client, viewer, "t1")).rejects.toBeInstanceOf(ReadError);
  });

  it("changes the switch through the server's function, never the teams table", async () => {
    const { client, calls } = stubClient({});
    expect(await setTeamRequests(client, "t1", true)).toEqual({ ok: true, message: "" });
    expect(client.rpc).toHaveBeenCalledWith("team_requests_set", { _team_id: "t1", _on: true });
    expect(calls).toEqual([]);
  });

  it("says so when the server refuses the change", async () => {
    expect(await setTeamRequests(stubClient({}, failed).client, "t1", true)).toEqual({
      ok: false,
      message: "Couldn't change People can ask to join. Try again.",
    });
  });
});

describe("requests to join a team", () => {
  const refusal = (code: string): Result => ({ data: null, error: { code, message: "refused" }, status: 400 });
  const waiting = [
    { request_id: "r0", team_id: "t9", profile_id: "p9", asked_at: "2026-11-01T15:00:00Z" },
    { request_id: "r1", team_id: "t1", profile_id: "p1", asked_at: "2026-11-03T04:30:00Z" },
    { request_id: "r2", team_id: "t1", profile_id: "h1", asked_at: "2026-11-03T15:00:00Z" },
    { request_id: "r3", team_id: "t1", profile_id: "gone", asked_at: "2026-11-04T15:00:00Z" },
  ];

  it("lists the team's waiting requests in the server's order, each named, dated in the church's time zone", async () => {
    const { client, calls } = stubClient(
      { profiles: [ok([{ id: "p1", first_name: "Isaac", last_name: "Seedly", preferred_name: null, suffix: null, avatar_url: "stored/p1.jpg" }])] },
      ok(waiting),
      [hiddenPerson("h1", "Ruth", "Fixtureton")],
    );
    expect(await readTeamRequests(client, viewer, group, "t1")).toEqual([
      { id: "r1", profileId: "p1", name: "Isaac Seedly", initials: "IS", avatar_url: "stored/p1.jpg", askedOn: "2026-11-02" },
      { id: "r2", profileId: "h1", name: "Ruth Fixtureton", initials: "RF", avatar_url: "stored/h1.jpg", askedOn: "2026-11-03" },
      { id: "r3", profileId: "gone", name: "Someone", initials: "?", avatar_url: null, askedOn: "2026-11-04" },
    ]);
    expect(client.rpc).toHaveBeenCalledWith("team_join_requests_waiting", { _group_id: "g1" });
    expect(calls[0].select).not.toMatch(/email|\*/);
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["in", "id", ["p1", "h1", "gone"]]]));
  });

  it("reads no profile when nothing waits on the team", async () => {
    const { client, calls } = stubClient({}, ok([waiting[0]]));
    await expect(readTeamRequests(client, viewer, group, "t1")).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });

  it("fails rather than show no requests when a read fails", async () => {
    await expect(readTeamRequests(stubClient({}, failed).client, viewer, group, "t1")).rejects.toBeInstanceOf(ReadError);
    await expect(readTeamRequests(stubClient({ profiles: [failed] }, ok(waiting)).client, viewer, group, "t1")).rejects.toBeInstanceOf(ReadError);
    await expect(readTeamRequests(stubClient({ profiles: [ok([])] }, ok(waiting), failed).client, viewer, group, "t1")).rejects.toBeInstanceOf(ReadError);
  });

  it("asks through the server's function, and answers with no words for the page to show", async () => {
    const { client, calls } = stubClient({});
    expect(await askToJoin(client, "t1")).toEqual({ ok: true, message: "" });
    expect(client.rpc).toHaveBeenCalledWith("team_join_request_ask", { _team_id: "t1" });
    expect(calls).toEqual([]);
  });

  it.each([
    ["TJ002", "This team isn't taking requests right now."],
    ["TJ003", "You're already on this team."],
    ["TJ001", "Couldn't send your request. Try again."],
    ["XX000", "Couldn't send your request. Try again."],
  ])("words a refused request by its code (%s)", async (code, message) => {
    expect(await askToJoin(stubClient({}, refusal(code)).client, "t1")).toEqual({ ok: false, message });
  });

  it("cancels the viewer's own request through the server's function", async () => {
    const { client } = stubClient({});
    const ASKED = "2026-11-03T15:00:00.123456+00:00";
    expect(await cancelRequest(client, "t1", ASKED)).toEqual({ ok: true, message: "Request cancelled." });
    expect(client.rpc).toHaveBeenCalledWith("team_join_request_cancel", { _team_id: "t1", _asked_at: ASKED });
    expect(await cancelRequest(stubClient({}, refusal("TJ005")).client, "t1", ASKED)).toEqual({ ok: false, message: "Your request was already answered." });
    expect(await cancelRequest(stubClient({}, failed).client, "t1", ASKED)).toEqual({ ok: false, message: "Couldn't cancel your request. Try again." });
  });

  it("approves and declines through the server's function, in the web's words", async () => {
    const { client } = stubClient({}, ok("approved"));
    expect(await answerRequest(client, { id: "r1", name: "Isaac Seedly" }, true)).toEqual({ ok: true, message: "Isaac Seedly is on the team." });
    expect(client.rpc).toHaveBeenCalledWith("team_join_request_answer", { _request_id: "r1", _approve: true });
    const { client: declining } = stubClient({}, ok("declined"));
    expect(await answerRequest(declining, { id: "r1", name: "Isaac Seedly" }, false)).toEqual({ ok: true, message: "Request declined." });
    expect(declining.rpc).toHaveBeenCalledTimes(1);
    expect(declining.rpc).toHaveBeenCalledWith("team_join_request_answer", { _request_id: "r1", _approve: false });
  });

  it("marks a request someone else answered first as gone, and any other failure as still there", async () => {
    expect(await answerRequest(stubClient({}, refusal("TJ004")).client, { id: "r1", name: "Isaac Seedly" }, true)).toEqual({
      ok: false,
      message: "That request isn't waiting anymore.",
      gone: true,
    });
    expect(await answerRequest(stubClient({}, failed).client, { id: "r1", name: "Isaac Seedly" }, false)).toEqual({
      ok: false,
      message: "Couldn't update the request. Try again.",
      gone: false,
    });
  });
});

describe("readTeamNote", () => {
  const row = {
    note: "Thanks\nall",
    sent_at: "2026-11-03T04:30:00Z",
    sender_first_name: "Zoe",
    sender_last_name: "Mockingham",
    sender_preferred_name: null,
    sender_suffix: null,
  };

  it("asks the server for the team's note and dates it in the church's time zone", async () => {
    const { client } = stubClient({}, ok([row]));
    expect(await readTeamNote(client, viewer, "t1")).toEqual({ heading: "Note from Zoe Mockingham", sentOn: "2026-11-02", note: "Thanks\nall" });
    expect(client.rpc).toHaveBeenCalledWith("serving_team_note", { _team_id: "t1" });
  });

  it("heads a note whose sender's account is gone as a note to the team", async () => {
    const gone = { ...row, sender_first_name: null, sender_last_name: null };
    expect((await readTeamNote(stubClient({}, ok([gone])).client, viewer, "t1"))?.heading).toBe("Note to the team");
  });

  it("answers no note when the server gives no row, and fails when the read does", async () => {
    expect(await readTeamNote(stubClient({}, ok([])).client, viewer, "t1")).toBeNull();
    await expect(readTeamNote(stubClient({}, failed).client, viewer, "t1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("emailTeam", () => {
  function respond(status: number, body: unknown) {
    const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it("asks the web app to send it, as the member, and says how many it reached", async () => {
    const fetchMock = respond(200, { sent: 3, openDates: [] });
    expect(await emailTeam(stubClient({}).client, "t1", "  Thanks!  ")).toEqual({ ok: true, message: "Sent to 3 team members." });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/serving\/broadcast$/);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual({ groupId: "t1", message: "Thanks!" });
  });

  it("sends no note when none was written, and names one member in the singular", async () => {
    const fetchMock = respond(200, { sent: 1 });
    expect(await emailTeam(stubClient({}).client, "t1", "  ")).toEqual({ ok: true, message: "Sent to 1 team member." });
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ groupId: "t1" });
  });

  it("says how many wait for the daily email limit to reset", async () => {
    respond(200, { sent: 80, queued: 20 });
    expect(await emailTeam(stubClient({}).client, "t1", "")).toEqual({
      ok: true,
      message: "Sent to 80 team members. 20 more go out when the daily email limit resets.",
    });
  });

  it("says how many could not be kept for after the reset", async () => {
    respond(200, { sent: 80, queued: 0, unsent: 20 });
    expect(await emailTeam(stubClient({}).client, "t1", "")).toEqual({
      ok: true,
      message: "Sent to 80 team members. 20 didn't get it. Let them know the open dates.",
    });
  });

  it("says only that nobody could be confirmed when the web app could confirm no one", async () => {
    respond(200, { sent: 0, queued: 0, unsent: 2, unconfirmed: true });
    expect(await emailTeam(stubClient({}).client, "t1", "Thanks")).toEqual({
      ok: true,
      message: "We couldn't confirm that anyone got it. Let them know the open dates.",
    });
  });

  it("takes a send that failed for everyone as a failure", async () => {
    respond(502, { error: "x" });
    expect(await emailTeam(stubClient({}).client, "t1", "Thanks")).toEqual({ ok: false, message: "Couldn't ask the team. Try again." });
  });

  it.each([
    [403, "Couldn't ask the team. You don't have permission to do that."],
    [429, "Couldn't ask the team. Wait a minute, then try again."],
    [404, "Couldn't ask the team. Try again."],
  ])("gives the web's words for %s", async (status, message) => {
    respond(status, { error: "x" });
    expect(await emailTeam(stubClient({}).client, "t1", "")).toEqual({ ok: false, message });
  });

  it("takes a page that is not the route's answer as a failure", async () => {
    respond(200, { html: true });
    expect(await emailTeam(stubClient({}).client, "t1", "")).toEqual({ ok: false, message: "Couldn't ask the team. Try again." });
  });
});

describe("team writes", () => {
  const form = { name: "  Greeters ", description: " ", color: "#112233", icon: "users", is_serving_role: false };

  it("adds a team at the next place, with the web's payload", async () => {
    const { client, calls } = stubClient({ teams: [ok([{ id: "t9" }])] });
    expect(await saveTeam(client, "g1", null, form, 3)).toEqual({ ok: true, message: "Team added." });
    expect(calls[0].filters[0]).toEqual([
      "insert",
      { name: "Greeters", description: null, color: "#112233", icon: "users", is_serving_role: false, group_id: "g1", display_order: 3 },
    ]);
  });

  it("needs a name", async () => {
    const { client, calls } = stubClient({});
    expect(await saveTeam(client, "g1", null, { ...form, name: " " }, 0)).toEqual({ ok: false, message: "Team name is required." });
    expect(calls).toEqual([]);
  });

  it("saves and deletes only within the group, and refuses when nothing was touched", async () => {
    const saved = stubClient({ teams: [ok([{ id: "t1" }])] });
    expect(await saveTeam(saved.client, "g1", "t1", form, 0)).toEqual({ ok: true, message: "Team updated." });
    expect(saved.calls[0].filters.slice(1)).toEqual([
      ["eq", "id", "t1"],
      ["eq", "group_id", "g1"],
    ]);
    const removed = stubClient({ teams: [ok([{ id: "t1" }])] });
    expect(await deleteTeam(removed.client, "g1", "t1")).toEqual({ ok: true, message: "Team deleted." });
    expect(removed.calls[0].filters).toEqual([["delete"], ["eq", "id", "t1"], ["eq", "group_id", "g1"]]);
    expect(await deleteTeam(stubClient({ teams: [ok([])] }).client, "g1", "t1")).toEqual({
      ok: false,
      message: "Couldn't delete the team. Try again.",
    });
  });

  it("swaps two teams' places", async () => {
    const a = { id: "a", name: "A", description: null, color: null, icon: null, is_serving_role: false, join_requests_open: false, display_order: 0 };
    const b = { ...a, id: "b", name: "B", display_order: 1 };
    const { client, calls } = stubClient({ teams: [ok([{ id: "a" }]), ok([{ id: "b" }])] });
    expect(await moveTeam(client, "g1", a, b)).toEqual({ ok: true, message: "" });
    expect(calls.map((c) => c.filters[0])).toEqual([
      ["update", { display_order: 1 }],
      ["update", { display_order: 0 }],
    ]);
    expect(calls[0].filters).toContainEqual(["eq", "display_order", 0]);
    expect(calls[1].filters).toContainEqual(["eq", "display_order", 1]);
    expect(await moveTeam(stubClient({ teams: [ok([{ id: "a" }]), ok([])] }).client, "g1", a, b)).toEqual({
      ok: false,
      message: "Couldn't reorder teams. Try again.",
    });
  });

  it("saves the serving email setting", async () => {
    const { client, calls } = stubClient({ group_settings: [ok([{ group_id: "g1" }])] });
    expect(await saveLinkMode(client, viewer, "g1", "login")).toEqual({ ok: true, message: "Email setting saved." });
    expect(calls[0].filters[0]).toEqual(["upsert", expect.objectContaining({ group_id: "g1", serving_link_mode: "login", updated_by: "u1" })]);
  });
});
