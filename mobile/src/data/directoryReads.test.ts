import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { directoryOrgName } from "./directoryReads";
import { createSupabaseBackend } from "./supabaseBackend";
import type { Viewer } from "./types";

type Result = { data: unknown; error: unknown };

/** A client whose every query on a table resolves to that table's result, recording what it selected. */
function stubClient(results: Record<string, Result>, rpc: Result = ok([])) {
  const selected: Record<string, string> = {};
  const query = (table: string): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) =>
          key === "then"
            ? (resolve: (r: Result) => void) => resolve(results[table])
            : key === "select"
              ? (columns: string) => {
                  selected[table] = columns;
                  return query(table);
                }
              : () => query(table),
      },
    );
  const client = { from: (table: string) => query(table), rpc: async () => rpc } as unknown as SupabaseClient;
  return { client, selected };
}

const ok = (data: unknown): Result => ({ data, error: null });
const failed: Result = { data: null, error: { message: "boom" } };

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  firstName: "Maya",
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

const tables = (overrides: Record<string, Result> = {}) => ({
  profiles_directory: ok([{ id: "u1", first_name: "Maya" }, { id: "u2", first_name: "Ruth" }]),
  families_directory_full: ok([household]),
  group_members: ok([
    { group_id: "g1", profile_id: "u1" },
    { group_id: "g1", profile_id: "u2" },
    { group_id: "g2", profile_id: "u1" },
  ]),
  organizations: ok({ directory_visibility: "shared_groups", group_discovery: true, display_name: null }),
  ...overrides,
});

describe("the directory read", () => {
  it("reads named columns, groups the rosters and keeps each household's people and anniversary", async () => {
    const { client, selected } = stubClient(tables());
    const read = await createSupabaseBackend(client).directory(viewer, ["g1", "g2"]);
    expect(selected.profiles_directory).not.toContain("*");
    expect(read.people.map((p) => p.id)).toEqual(["u1", "u2"]);
    expect(read.rosters).toEqual({ g1: ["u1", "u2"], g2: ["u1"] });
    expect(read.households[0]).toMatchObject({ anniversary_month: 6, anniversary_day: 9, anniversary_year: 2012 });
    expect(read.households[0].people.map((p) => p.id)).toEqual(["u1", "f1"]);
    expect(read.households[0].family_members_list).toHaveLength(2);
    expect(read).toMatchObject({ orgVisible: false, discoveryOn: true, orgName: "Grace Church" });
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
    expect(read).toMatchObject({ orgVisible: false, discoveryOn: false, orgName: "Grace Church" });
  });

  it("fails when the people, households or rosters can't be read", async () => {
    for (const table of ["profiles_directory", "families_directory_full", "group_members"]) {
      const { client } = stubClient(tables({ [table]: failed }));
      await expect(createSupabaseBackend(client).directory(viewer, ["g1"])).rejects.toBeInstanceOf(ReadError);
    }
  });

  it("reads no roster when the member has no group", async () => {
    const { client, selected } = stubClient(tables({ group_members: failed }));
    expect((await createSupabaseBackend(client).directory(viewer, [])).rosters).toEqual({});
    expect(selected.group_members).toBeUndefined();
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
  it("prefers the church's display name, then its name", () => {
    expect(directoryOrgName(" Grace ", "Grace Church")).toBe("Grace");
    expect(directoryOrgName("  ", "Grace Church")).toBe("Grace Church");
    expect(directoryOrgName(null, null)).toBe("your church");
  });
});
