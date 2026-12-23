import type { SupabaseClient } from "@supabase/supabase-js";

import { teamServiceDates, todayIn } from "@/shared/servingDates";

import { ReadError } from "./backend";
import type { HiddenPerson } from "./hiddenPeople";
import { has, ok as rows, pagingClient, type Statement } from "./recordingClient";
import { findSpouse, isCoupleMember, readServingHome, readServingTeam, readServingTeams, servingOffered } from "./servingReads";
import { hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { GroupMembership, Viewer } from "./types";

type Result = { data: unknown; error: unknown };
type Call = { table: string; select: string; filters: [method: string, ...args: unknown[]][] };

const ok = (data: unknown): Result => ({ data, error: null });
const failed: Result = { data: null, error: { message: "boom" } };

/** A client that answers each table's queries in the order given, recording what each one asked. */
function stubClient(results: Record<string, Result[]>, hidden?: HiddenPerson[] | Result) {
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
    rpc: () => hiddenRpc(hidden),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};
const group = (isLeader = false, permissions: string[] = []): GroupMembership => ({
  groupId: "g1",
  name: "Group A",
  isLeader,
  permissions,
  color: "#B85C38",
});

const scopedToOrg = (calls: Call[]) =>
  calls.filter((c) => c.table !== "profiles").every((c) => c.filters.some(([m, col, v]) => m === "eq" && col === "org_id" && v === "o1"));

const SETTINGS = { enabled: true, schedule: "rolling", window_weeks: 4, date_from: null, date_to: null, extra_weeks: 1 };
const TEAM = { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true };
const person = (id: string, first: string) => ({ id, first_name: first, last_name: "Mockingham", preferred_name: null, suffix: null });

describe("isCoupleMember", () => {
  it.each([
    ["primary", true],
    ["spouse", true],
    ["child", false],
    [null, false],
  ])("a %s is one of a couple: %s", (relationship, expected) => {
    expect(isCoupleMember({ family_id: "f1", relationship })).toBe(expected);
  });

  it("needs a household", () => {
    expect(isCoupleMember({ family_id: null, relationship: "primary" })).toBe(false);
  });
});

describe("servingOffered", () => {
  it("is yes for whoever manages the group's teams, without a read", async () => {
    const { client, calls } = stubClient({});
    await expect(servingOffered(client, viewer, group(true))).resolves.toBe(true);
    await expect(servingOffered(client, viewer, group(false, ["teams"]))).resolves.toBe(true);
    expect(calls).toEqual([]);
  });

  it("is yes for a member on one of the group's teams", async () => {
    const { client, calls } = stubClient({ team_members: [ok([{ team_id: "t1" }])] });
    await expect(servingOffered(client, viewer, group())).resolves.toBe(true);
    expect(calls[0].filters).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "profile_id", "u1"],
        ["eq", "teams.group_id", "g1"],
      ]),
    );
  });

  it("is no for a member on no team, and when the read fails", async () => {
    await expect(servingOffered(stubClient({ team_members: [ok([])] }).client, viewer, group())).resolves.toBe(false);
    await expect(servingOffered(stubClient({ team_members: [failed] }).client, viewer, group())).resolves.toBe(false);
  });
});

describe("findSpouse", () => {
  const self = { family_id: "f1", relationship: "primary" };

  it("reads the other half of the couple on the team, and never an address", async () => {
    const { client, calls } = stubClient({ team_members: [ok({ profiles: person("u2", "Chloe") })] });
    await expect(findSpouse(client, viewer, self, "t1")).resolves.toEqual({ id: "u2", name: "Chloe" });
    expect(calls[0].select).not.toMatch(/email|\*/);
    expect(calls[0].filters).toEqual(
      expect.arrayContaining([
        ["eq", "team_id", "t1"],
        ["eq", "org_id", "o1"],
        ["eq", "profiles.family_id", "f1"],
        ["in", "profiles.relationship", ["primary", "spouse"]],
        ["neq", "profiles.id", "u1"],
      ]),
    );
  });

  it("offers nobody when the viewer cannot read a spouse on the team", async () => {
    await expect(findSpouse(stubClient({ team_members: [ok(null)] }).client, viewer, self, "t1")).resolves.toBeNull();
  });

  it("offers nobody when the read fails", async () => {
    await expect(findSpouse(stubClient({ team_members: [failed] }).client, viewer, self, "t1")).resolves.toBeNull();
  });

  it("asks nothing for someone who is not one of a couple", async () => {
    const { client, calls } = stubClient({});
    await expect(findSpouse(client, viewer, { family_id: "f1", relationship: "child" }, "t1")).resolves.toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("readServingTeams", () => {
  it("reads the group's teams, each query inside the viewer's church", async () => {
    const { client, calls } = stubClient({
      teams: [ok([TEAM])],
      serving_team_settings: [ok([{ team_id: "t1", ...SETTINGS }])],
      team_members: [
        ok([
          { team_id: "t1", is_leader: true, profiles: { ...person("u2", "Chloe"), role: "member", avatar_url: null } },
          { team_id: "t1", is_leader: false, profiles: { ...person("u3", "Sam"), role: "pending", avatar_url: null } },
          { team_id: "t1", is_leader: false, profiles: null },
        ]),
        ok([{ team_id: "t1", is_leader: false }]),
      ],
      serving_signups: [ok([{ team_id: "t1", service_date: "2099-01-04" }])],
    });
    const read = await readServingTeams(client, viewer, group());
    expect(read.teams).toEqual([TEAM]);
    expect(read.settings.t1.enabled).toBe(true);
    expect(read.rosters.t1).toEqual([{ ...person("u2", "Chloe"), avatar_url: null, is_leader: true }]);
    expect(read.memberships).toEqual({ t1: false });
    expect(read.covered).toEqual({ t1: ["2099-01-04"] });
    expect(scopedToOrg(calls)).toBe(true);
    expect(calls.map((c) => c.select).join(" ")).not.toMatch(/email|\*/);
  });

  it("names a hidden person on a team", async () => {
    const { client } = stubClient(
      {
        teams: [ok([TEAM])],
        serving_team_settings: [ok([])],
        team_members: [ok([{ team_id: "t1", profile_id: "h1", is_leader: false, profiles: null }]), ok([])],
        serving_signups: [ok([])],
      },
      [hiddenPerson("h1", "Ruth", "Fixtureton")],
    );
    const read = await readServingTeams(client, viewer, group());
    expect(read.rosters.t1).toMatchObject([{ id: "h1", first_name: "Ruth", avatar_url: "stored/h1.jpg", is_leader: false }]);
  });

  it("stops at a group with no teams", async () => {
    const { client, calls } = stubClient({ teams: [ok([])] });
    expect((await readServingTeams(client, viewer, group())).teams).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("fails when a read fails", async () => {
    await expect(readServingTeams(stubClient({ teams: [failed] }).client, viewer, group())).rejects.toBeInstanceOf(ReadError);
    const { client } = stubClient({ teams: [ok([TEAM])], serving_team_settings: [failed], team_members: [ok([]), ok([])], serving_signups: [ok([])] });
    await expect(readServingTeams(client, viewer, group())).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readServingTeam", () => {
  const signupRow = {
    id: "s1",
    service_date: "2099-01-04",
    created_by: "u1",
    serving_signup_attendees: [{ profiles: { ...person("u1", "Henry"), family_id: "f1", relationship: "primary" } }, { profiles: null }],
  };
  const answers = (settings: unknown, membership: unknown, team: unknown = TEAM) => ({
    profiles: [ok({ id: "u1", family_id: "f1", relationship: "primary" })],
    teams: [ok(team)],
    serving_team_settings: [ok(settings)],
    team_members: [ok(membership), ok({ profiles: person("u2", "Chloe") })],
    serving_signups: [ok([signupRow]), ok([])],
  });

  it("names a hidden person on a date without a household, and counts someone it can't name", async () => {
    const row = {
      ...signupRow,
      serving_signup_attendees: [
        { profile_id: "h1", profiles: null },
        { profile_id: "gone", profiles: null },
      ],
    };
    const { client } = stubClient({ ...answers(SETTINGS, { is_leader: false }), serving_signups: [ok([row]), ok([]), ok([row]), ok([])] }, [
      hiddenPerson("h1", "Ruth", "Fixtureton"),
    ]);
    const read = await readServingTeam(client, viewer, group(), "t1");
    const [shown] = read!.signups.concat(read!.past);
    expect(shown.attendees).toMatchObject([{ id: "h1", first_name: "Ruth", family_id: null, relationship: null }]);
    expect(shown.hidden).toBe(1);
  });

  it("reads the team's dates, who is on them and the viewer's spouse", async () => {
    const { client, calls } = stubClient(answers(SETTINGS, { is_leader: false }));
    const read = await readServingTeam(client, viewer, group(), "t1");
    expect(read?.dates).toHaveLength(4);
    expect(read?.membership).toEqual({ is_leader: false });
    expect(read?.signups).toEqual([
      {
        id: "s1",
        service_date: "2099-01-04",
        created_by: "u1",
        attendees: [{ ...person("u1", "Henry"), family_id: "f1", relationship: "primary" }],
        hidden: 1,
      },
    ]);
    expect(read?.self).toEqual({ family_id: "f1", relationship: "primary" });
    expect(calls.find((c) => c.table === "serving_signups")!.select).toContain("family_id, relationship");
    expect(read?.spouse).toEqual({ id: "u2", name: "Chloe" });
    expect(scopedToOrg(calls)).toBe(true);
    const own = calls.find((c) => c.table === "profiles")!;
    expect(own.select).toBe("id, family_id, relationship");
    expect(own.filters).toContainEqual(["eq", "id", "u1"]);
    expect(calls.find((c) => c.table === "teams")!.filters).toContainEqual(["eq", "group_id", "g1"]);
  });

  it("has no page for a team outside the group", async () => {
    const { client } = stubClient(answers(SETTINGS, null, null));
    await expect(readServingTeam(client, viewer, group(), "t1")).resolves.toBeNull();
  });

  it("keeps a roster-only team closed to a member, and open to its lead and to whoever manages teams", async () => {
    const off = { ...SETTINGS, enabled: false };
    await expect(readServingTeam(stubClient(answers(off, { is_leader: false })).client, viewer, group(), "t1")).resolves.toBeNull();
    await expect(readServingTeam(stubClient(answers(null, null)).client, viewer, group(), "t1")).resolves.toBeNull();
    expect(await readServingTeam(stubClient(answers(off, { is_leader: true })).client, viewer, group(), "t1")).not.toBeNull();
    expect(await readServingTeam(stubClient(answers(null, null)).client, viewer, group(false, ["teams"]), "t1")).not.toBeNull();
  });

  it("fails when the schedule cannot be read", async () => {
    const { client } = stubClient({ ...answers(SETTINGS, null), serving_signups: [failed, ok([])] });
    await expect(readServingTeam(client, viewer, group(), "t1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readServingHome", () => {
  it("asks nothing for a leader", async () => {
    const { client, calls } = stubClient({});
    await expect(readServingHome(client, viewer, group(true))).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });

  it("makes a card for a team the member is on that has an open date", async () => {
    const team = (id: string, name: string) => ({ team_id: id, schedule: "rolling", window_weeks: 2, date_from: null, date_to: null, teams: { name } });
    const { client, calls } = stubClient({
      serving_team_settings: [ok([team("t1", "Serving Team"), team("t2", "Welcome Team")])],
      team_members: [ok([{ team_id: "t1" }])],
      serving_signups: [ok([])],
    });
    const cards = await readServingHome(client, viewer, group());
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ teamId: "t1", title: "Serving Team needs people", signedUp: false });
    expect(scopedToOrg(calls)).toBe(true);
  });

  it("fails when a read fails", async () => {
    const { client } = stubClient({ serving_team_settings: [failed], team_members: [ok([])], serving_signups: [ok([])] });
    await expect(readServingHome(client, viewer, group())).rejects.toBeInstanceOf(ReadError);
  });
});

describe("long lists", () => {
  const many = <T,>(make: (i: number) => T) => Array.from({ length: 1001 }, (_, i) => make(i));
  const orderOf = (statement: Statement) => statement.filters.filter(([method]) => method === "order").map(([, column]) => column);
  const inOrg = (statements: Statement[]) =>
    statements.filter((s) => s.table !== "profiles").every((s) => has(s, "eq", "org_id", "o1"));

  it("reads every team member and covered date of the group's teams past one page", async () => {
    const { client, statements } = pagingClient((s) => {
      if (s.table === "teams") return rows([TEAM]);
      if (s.table === "serving_team_settings") return rows([{ team_id: "t1", ...SETTINGS }]);
      if (s.table === "team_members") {
        return rows(
          has(s, "eq", "profile_id", "u1")
            ? []
            : many((i) => ({ team_id: "t1", is_leader: false, profiles: { ...person(`p${i}`, "Sam"), role: "member", avatar_url: null } })),
        );
      }
      return rows(many((i) => ({ team_id: "t1", service_date: `date-${i}` })));
    });
    const read = await readServingTeams(client, viewer, group());
    expect(read.rosters.t1).toHaveLength(1001);
    expect(read.covered.t1).toHaveLength(1001);
    expect(read.covered.t1[1000]).toBe("date-1000");
    expect(orderOf(statements.find((s) => s.table === "team_members" && !has(s, "eq", "profile_id", "u1"))!)).toEqual(["team_id", "profile_id"]);
    expect(orderOf(statements.find((s) => s.table === "serving_signups")!)).toEqual(["team_id", "service_date"]);
    expect(inOrg(statements)).toBe(true);
  });

  it("reads a team's upcoming and past dates past one page", async () => {
    const signup = (id: string) => ({ id, service_date: id, created_by: "u1", serving_signup_attendees: [] });
    const { client, statements } = pagingClient((s) => {
      if (s.table === "profiles") return rows({ id: "u1", family_id: null, relationship: null });
      if (s.table === "teams") return rows(TEAM);
      if (s.table === "serving_team_settings") return rows(SETTINGS);
      if (s.table === "team_members") return rows({ is_leader: false });
      return rows(many((i) => signup(`${s.filters.some(([method]) => method === "lt") ? "past" : "next"}-${i}`)));
    });
    const read = await readServingTeam(client, viewer, group(), "t1");
    expect(read?.signups).toHaveLength(1001);
    expect(read?.signups[1000].id).toBe("next-1000");
    expect(read?.past).toHaveLength(1001);
    expect(read?.past[1000].id).toBe("past-1000");
    for (const s of statements.filter((x) => x.table === "serving_signups")) expect(orderOf(s)).toEqual(["service_date"]);
    expect(inOrg(statements)).toBe(true);
  });

  it("makes no Home card for a team whose last open date is covered past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 2, date_from: null, date_to: null }, todayIn(viewer.timeZone));
    const { client, statements } = pagingClient((s) => {
      if (s.table === "serving_team_settings") {
        return rows([{ team_id: "t1", schedule: "rolling", window_weeks: 2, date_from: null, date_to: null, teams: { name: "Serving Team" } }]);
      }
      if (s.table === "team_members") return rows([{ team_id: "t1" }]);
      return rows([
        ...Array.from({ length: 1000 }, () => ({ team_id: "t2", service_date: dates[0], serving_signup_attendees: [] })),
        ...dates.map((service_date) => ({ team_id: "t1", service_date, serving_signup_attendees: [{ profile_id: "u2" }] })),
      ]);
    });
    await expect(readServingHome(client, viewer, group())).resolves.toEqual([]);
    expect(orderOf(statements.find((s) => s.table === "serving_signups")!)).toEqual(["service_date", "id"]);
    expect(inOrg(statements)).toBe(true);
  });
});
