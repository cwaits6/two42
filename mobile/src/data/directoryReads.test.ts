import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { directoryOrgName } from "./directoryReads";
import type { HiddenPerson } from "./hiddenPeople";
import { createSupabaseBackend } from "./supabaseBackend";
import { HIDDEN_RPC, hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { OwnProfile, Viewer } from "./types";

type Result = { data: unknown; error: unknown };
type Range = [from: number, to: number];

/**
 * A client whose every query on a table resolves to that table's result, or to the result for the range it
 * asked for, recording what it selected and each range.
 */
function stubClient(results: Record<string, Result | ((range: Range) => Result)>, rpc: Result = ok([]), hidden?: HiddenPerson[] | Result) {
  const selected: Record<string, string> = {};
  const ranges: Record<string, Range[]> = {};
  const query = (table: string, range: Range = [0, 0]): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === "then") {
            const result = results[table];
            return (resolve: (r: Result) => void) => resolve(typeof result === "function" ? result(range) : result);
          }
          if (key === "select")
            return (columns: string) => {
              selected[table] = columns;
              return query(table, range);
            };
          if (key === "range")
            return (from: number, to: number) => {
              (ranges[table] ??= []).push([from, to]);
              return query(table, [from, to]);
            };
          return () => query(table, range);
        },
      },
    );
  const client = { from: (table: string) => query(table), rpc: (name: string) => (name === HIDDEN_RPC ? hiddenRpc(hidden) : Promise.resolve(rpc)) } as unknown as SupabaseClient;
  return { client, selected, ranges };
}

const ok = (data: unknown): Result => ({ data, error: null });
const failed: Result = { data: null, error: { message: "boom" } };

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  lastName: null,
  suffix: null,
  preferredName: null,
  timeZone: "America/Chicago",
  churchName: "Grace Church",
};

const household = {
  id: "h1",
  family_name: "Miller",
  phone_home: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  anniversary_month: 6,
  anniversary_day: 9,
  anniversary_year: 2012,
  members: [{ id: "u1", first_name: "Maya", relationship: "primary" }],
  family_members_list: [
    { id: "f1", first_name: "Sam", relationship: "child", claimed_profile_id: null },
    { id: "f2", first_name: "Ann", relationship: "spouse", claimed_profile_id: "u9" },
  ],
};

const tables = (overrides: Record<string, Result | ((range: Range) => Result)> = {}) => ({
  profiles_directory: ok([{ id: "u1", first_name: "Maya" }, { id: "u2", first_name: "Ruth" }]),
  families_directory_full: ok([household]),
  group_members: ok([
    { group_id: "g1", profile_id: "u1" },
    { group_id: "g1", profile_id: "u2" },
    { group_id: "g2", profile_id: "u1" },
  ]),
  organizations: ok({ directory_visibility: "shared_groups", group_discovery: true, display_name: null }),
  profiles: ok({ family_id: "h1" }),
  ...overrides,
});

describe("the directory read", () => {
  it("reads named columns, groups the rosters and keeps each household's people and anniversary", async () => {
    const { client, selected } = stubClient(tables());
    const read = await createSupabaseBackend(client).directory(viewer, ["g1", "g2"]);
    expect(selected.profiles_directory).not.toContain("*");
    // The filters and the full entry read these; teams arrive in the view's own `groups` column.
    for (const column of ["gender", "groups", "birth_year", "bio"]) expect(selected.profiles_directory).toContain(column);
    expect(read.people[0].groups).toEqual([]);
    expect(selected.profiles).toBe("family_id");
    expect(read.viewerFamilyId).toBe("h1");
    expect(read.people.map((p) => p.id)).toEqual(["u1", "u2"]);
    expect(read.rosters).toEqual({ g1: new Set(["u1", "u2"]), g2: new Set(["u1"]) });
    expect(read.households[0]).toMatchObject({ anniversary_month: 6, anniversary_day: 9, anniversary_year: 2012 });
    expect(read.households[0].people.map((p) => p.id)).toEqual(["u1", "f1"]);
    expect(read.households[0].family_members_list).toHaveLength(2);
    expect(read).toMatchObject({ orgVisible: false, discoveryOn: true, orgName: "two42" });
  });

  it("offers everyone in the church only when the church lists everyone", async () => {
    const { client } = stubClient(
      tables({ organizations: ok({ directory_visibility: "org", group_discovery: false, display_name: "Grace" }) }),
    );
    expect(await createSupabaseBackend(client).directory(viewer, ["g1"])).toMatchObject({
      orgVisible: true,
      discoveryOn: false,
      orgName: "Grace",
    });
  });

  it("keeps the people but offers no one outside the member's groups when the settings can't be read", async () => {
    const { client } = stubClient(tables({ organizations: failed }));
    const read = await createSupabaseBackend(client).directory(viewer, ["g1"]);
    expect(read.people).toHaveLength(2);
    expect(read).toMatchObject({ orgVisible: false, discoveryOn: false, orgName: "two42", unreadParts: ["orgVisible", "discoveryOn", "orgName"] });
  });

  it("still shows the directory, with no household of the member's own, when their profile can't be read", async () => {
    const { client } = stubClient(tables({ profiles: failed }));
    const read = await createSupabaseBackend(client).directory(viewer, ["g1"]);
    expect(read.people).toHaveLength(2);
    expect(read).toMatchObject({ viewerFamilyId: null, unreadParts: ["viewerFamilyId"] });
  });

  it("fails when the people, households or rosters can't be read", async () => {
    for (const table of ["profiles_directory", "families_directory_full", "group_members"]) {
      const { client } = stubClient(tables({ [table]: failed }));
      await expect(createSupabaseBackend(client).directory(viewer, ["g1"])).rejects.toBeInstanceOf(ReadError);
    }
  });

  it("adds the hidden people of the member's groups as rows of a name and photo, and nothing else", async () => {
    const { client } = stubClient(tables(), ok([]), [hiddenPerson("h9", "Rita", "Quill", { preferred_name: "Ri", has_login: false })]);
    const read = await createSupabaseBackend(client).directory(viewer, ["g1"]);
    const row = read.people.find((p) => p.id === "h9")!;
    const { groups, relationship, ...rest } = row;
    expect(Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== null))).toEqual({
      id: "h9",
      first_name: "Rita",
      last_name: "Quill",
      preferred_name: "Ri",
      avatar_url: "stored/h9.jpg",
      has_login: false,
      hidden: true,
    });
    expect([groups, relationship]).toEqual([[], "primary"]);
    expect(read.people.filter((p) => p.hidden)).toHaveLength(1);
  });

  it("lists someone once, as their name and photo, when both reads return them", async () => {
    const before = await createSupabaseBackend(stubClient(tables()).client).directory(viewer, ["g1"]);
    const { id } = before.people[0];
    const { client } = stubClient(tables(), ok([]), [hiddenPerson(id, "Rita", "Quill")]);
    const read = await createSupabaseBackend(client).directory(viewer, ["g1"]);
    expect(read.people.filter((p) => p.id === id)).toEqual([expect.objectContaining({ hidden: true })]);
    expect(read.people).toHaveLength(before.people.length);
  });

  it("fails when the hidden people can't be read", async () => {
    const { client } = stubClient(tables(), ok([]), failed);
    await expect(createSupabaseBackend(client).directory(viewer, ["g1"])).rejects.toBeInstanceOf(ReadError);
  });

  it("reads past the row limit a page at a time, so a large church loses no one", async () => {
    const everyone = Array.from({ length: 501 }, (_, i) => ({ id: `p${i}`, first_name: "Pat" }));
    const { client, ranges } = stubClient(
      tables({ profiles_directory: ([from, to]) => ok(everyone.slice(from, to + 1)) }),
    );
    const read = await createSupabaseBackend(client).directory(viewer, ["g1"]);
    expect(ranges.profiles_directory).toEqual([
      [0, 499],
      [500, 999],
    ]);
    expect(new Set(read.people.map((p) => p.id)).size).toBe(501);
  });

  it("reads no roster when the member has no group", async () => {
    const { client, selected } = stubClient(tables({ group_members: failed }));
    expect((await createSupabaseBackend(client).directory(viewer, [])).rosters).toEqual({});
    expect(selected.group_members).toBeUndefined();
  });
});

describe("the member's own household", () => {
  it("marks a member without an account, apart from account holders and people only listed", async () => {
    const { client, selected } = stubClient({
      family_units: ok({ id: "h1", family_name: "Miller", phone_profile_id: null }),
      profiles: ok([
        { id: "u2", first_name: "Ruth", relationship: "spouse", has_login: true },
        { id: "u3", first_name: "Eli", relationship: "child", has_login: false },
      ]),
      family_members: ok([{ id: "f1", first_name: "Sam", relationship: "child" }]),
    });
    const own = await createSupabaseBackend(client).ownHousehold(viewer, { id: "u1", family_id: "h1", relationship: "primary" } as OwnProfile);
    expect(selected.profiles.split(", ")).toContain("has_login");
    const people = new Map(own!.people.map((p) => [p.id, p]));
    expect([...people.keys()].sort()).toEqual(["f1", "u2", "u3"]);
    expect(people.get("u3")).toMatchObject({ noAccount: true, isMember: true });
    expect(people.get("u2")!.noAccount).toBe(false);
    expect(people.get("u2")!.isMember).toBeFalsy();
    expect(people.get("f1")!.noAccount).toBe(true);
    expect(people.get("f1")!.isMember).toBeFalsy();
  });

  it("reads each member's gender, which decides whether a child's row says Son or Daughter", async () => {
    const { client, selected } = stubClient({
      family_units: ok({ id: "h1", family_name: "Miller", phone_profile_id: null }),
      profiles: ok([
        { id: "u3", first_name: "Eli", relationship: "child", gender: "male", has_login: false },
        { id: "u4", first_name: "Ada", relationship: "child", gender: "female", has_login: true },
      ]),
      family_members: ok([]),
    });
    const own = await createSupabaseBackend(client).ownHousehold(viewer, { id: "u1", family_id: "h1", relationship: "primary" } as OwnProfile);
    expect(selected.profiles.split(", ")).toContain("gender");
    const people = new Map(own!.people.map((p) => [p.id, p]));
    expect(people.get("u3")).toMatchObject({ relationship: "child", gender: "male" });
    expect(people.get("u4")).toMatchObject({ relationship: "child", gender: "female" });
  });
});

describe("a group's teams and labels", () => {
  const roster = (overrides: Record<string, Result> = {}) => ({
    group_members: ok([
      { id: "m1", profile_id: "u1" },
      { id: "m2", profile_id: "u2" },
    ]),
    teams: ok([{ id: "t1", name: "Hospitality", color: "#B85C38", icon: null, description: "left out" }]),
    team_members: ok([
      { team_id: "t1", profile_id: "u1", teams: { group_id: "g1" } },
      { team_id: "t2", profile_id: "u1", teams: { group_id: "g1" } },
    ]),
    group_labels: ok([{ id: "l1", name: "Greeter", color: null }]),
    group_member_labels: ok([
      { group_member_id: "m2", label_id: "l1" },
      { group_member_id: "gone", label_id: "l1" },
    ]),
    ...overrides,
  });

  it("reads the web's five lists and indexes who is on each team and holds each label", async () => {
    const { client, selected } = stubClient(roster());
    const read = await createSupabaseBackend(client).groupRoster(viewer, "g1");
    expect(selected).toEqual({
      group_members: "id, profile_id",
      teams: "id, name, color, icon",
      team_members: "team_id, profile_id, teams!inner(group_id)",
      group_labels: "id, name, color",
      group_member_labels: "group_member_id, label_id",
    });
    expect(read.teams).toEqual([{ id: "t1", name: "Hospitality", color: "#B85C38", icon: null }]);
    expect(read.labels).toEqual([{ id: "l1", name: "Greeter", color: null }]);
    expect(read.index.teamsByProfile).toEqual(new Map([["u1", new Set(["t1", "t2"])]]));
    // A label on a membership the member can't read is held by no one they can see.
    expect(read.index.labelsByProfile).toEqual(new Map([["u2", new Set(["l1"])]]));
  });

  it("fails when any of them can't be read, so no filter is offered", async () => {
    for (const table of Object.keys(roster())) {
      const { client } = stubClient(roster({ [table]: failed }));
      await expect(createSupabaseBackend(client).groupRoster(viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    }
  });
});

describe("the directory's groups", () => {
  const row = {
    id: "g3",
    name: "Group C",
    description: null,
    member_count: 4,
    is_private: false,
    join_policy: "something new",
    viewer_role: null,
    request_status: null,
    color: null,
  };

  it("reads the groups the member may see, reading an unknown join policy as approval", async () => {
    const { client } = stubClient(tables(), ok([row]));
    expect(await createSupabaseBackend(client).directoryGroups(viewer)).toEqual([{ ...row, join_policy: "approval" }]);
  });

  it("fails when they can't be read", async () => {
    const { client } = stubClient(tables(), failed);
    await expect(createSupabaseBackend(client).directoryGroups(viewer)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("directoryOrgName", () => {
  it("is the church's display name, trimmed", () => {
    expect(directoryOrgName(" Grace ")).toBe("Grace");
  });

  it("falls back to the web app's default name, never the church's stored name", () => {
    expect(directoryOrgName("  ")).toBe("two42");
    expect(directoryOrgName(null)).toBe("two42");
    expect(directoryOrgName(42)).toBe("two42");
  });

  it("strips control characters as the web app does", () => {
    expect(directoryOrgName("Grace\r\nChurch\u0007")).toBe("GraceChurch");
    expect(directoryOrgName("\u0000\u009f")).toBe("two42");
  });
});
