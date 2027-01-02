import { ReadError } from "./backend";
import { readRoleChanges, ROLE_CHANGES_PAGE } from "./roleChanges";
import { ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "me", orgId: "o1", role: "admin", timeZone: "America/New_York" } as Viewer;
const AT = "2026-12-10T20:04:00.123456+00:00";
const row = (id: string, over: object = {}) => ({
  id,
  change: "leader_added",
  permission: null,
  profile_id: "sam",
  team_name: null,
  actor_id: "dana",
  group_id: "g1",
  created_at: AT,
  ...over,
});
const person = (id: string, first_name: string, last_name: string) => ({ id, first_name, last_name, preferred_name: null, suffix: null });
const group = { id: "g1", name: "Young Families" };
// The stand-in client returns whole rows whatever was asked for, so a column left out of a read shows only here.
const columnsAsked = (query: unknown[][]) => query.filter(([call]) => call === "select").map(([, columns]) => String(columns).split(", ").sort());
const names = {
  profiles: ok([person("sam", "Sam", "Ortiz"), person("dana", "Dana", "Lee")]),
  groups: ok([group]),
};

describe("readRoleChanges", () => {
  it("words each line as the web does, in the church's time zone", async () => {
    const { client, queries } = recordingClient({
      ...names,
      role_changes: ok([
        row("3"),
        row("2", { change: "team_permission_added", permission: "calendar", profile_id: null, team_name: "Events" }),
        row("1", { change: "prayer_team_left", profile_id: "gone", actor_id: null }),
      ]),
    });
    const page = await readRoleChanges(client, viewer, null);
    expect(page).toEqual({
      lines: [
        { id: "3", text: "Sam Ortiz became a leader of Young Families.", detail: "By Dana Lee on Dec 10, 2026, 3:04 PM" },
        { id: "2", text: "The Events team of Young Families was given Manage calendar.", detail: "By Dana Lee on Dec 10, 2026, 3:04 PM" },
        { id: "1", text: "Someone left the prayer team of Young Families.", detail: "Not recorded who did this · Dec 10, 2026, 3:04 PM" },
      ],
      next: null,
    });
    for (const table of ["role_changes", "profiles", "groups"]) expect(queries[table][0]).toContainEqual(["eq", "org_id", "o1"]);
    expect(columnsAsked(queries.role_changes[0])).toEqual([Object.keys(row("3")).sort()]);
    expect(columnsAsked(queries.profiles[0])).toEqual([Object.keys(person("sam", "Sam", "Ortiz")).sort()]);
    expect(columnsAsked(queries.groups[0])).toEqual([Object.keys(group).sort()]);
    expect(queries.role_changes[0]).not.toContainEqual(expect.arrayContaining(["or"]));
  });

  it("shows fifty at a time, newest first, and says where the next page starts", async () => {
    const rows = Array.from({ length: ROLE_CHANGES_PAGE + 1 }, (_, at) => row(String(at)));
    const { client, queries } = recordingClient({ ...names, role_changes: ok(rows) });
    const page = await readRoleChanges(client, viewer, null);
    expect(page.lines).toHaveLength(50);
    expect(page.next).toEqual({ id: "49", created_at: AT });
    expect(queries.role_changes[0]).toEqual(
      expect.arrayContaining([
        ["order", "created_at", { ascending: false }],
        ["order", "id", { ascending: false }],
        ["limit", 51],
      ]),
    );
  });

  it("has no next page when exactly fifty are left", async () => {
    const rows = Array.from({ length: ROLE_CHANGES_PAGE }, (_, at) => row(String(at)));
    expect((await readRoleChanges(recordingClient({ ...names, role_changes: ok(rows) }).client, viewer, null)).next).toBeNull();
  });

  it("continues after the last line read, telling changes of the same moment apart", async () => {
    const { client, queries } = recordingClient({ ...names, role_changes: ok([row("48")]) });
    await readRoleChanges(client, viewer, { id: "49", created_at: AT });
    expect(queries.role_changes[0]).toContainEqual(["or", `created_at.lt."${AT}",and(created_at.eq."${AT}",id.lt.49)`]);
  });

  it("reads each name once, and none for an empty list", async () => {
    const { client, queries } = recordingClient({ ...names, role_changes: ok([row("2"), row("1")]) });
    await readRoleChanges(client, viewer, null);
    expect(queries.profiles).toHaveLength(1);
    expect(queries.profiles[0]).toContainEqual(["in", "id", ["sam", "dana"]]);
    const none = recordingClient({ ...names, role_changes: ok([]) });
    await expect(readRoleChanges(none.client, viewer, null)).resolves.toEqual({ lines: [], next: null });
    expect(none.queries.profiles).toBeUndefined();
  });

  it.each(["role_changes", "profiles", "groups"])("fails, never shows part of the story, when %s can't be read", async (table) => {
    const { client } = recordingClient({ role_changes: ok([row("1")]), ...names, [table]: refused });
    await expect(readRoleChanges(client, viewer, null)).rejects.toBeInstanceOf(ReadError);
  });
});
