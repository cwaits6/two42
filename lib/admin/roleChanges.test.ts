import { describe, expect, it } from "vitest";
import { roleChangeLine, type RoleChangeRow } from "@/lib/admin/roleChanges";

const PEOPLE = new Map([
  ["sam", "Sam Ortiz"],
  ["dana", "Dana Lee"],
]);
const GROUPS = new Map([["g1", "Young Families"]]);
const ZONE = "America/Chicago";

const row = (over: Partial<RoleChangeRow>): RoleChangeRow => ({
  id: "c1",
  change: "leader_added",
  permission: null,
  profile_id: "sam",
  team_name: null,
  actor_id: "dana",
  group_id: "g1",
  created_at: "2026-12-10T21:04:00Z",
  ...over,
});

const line = (over: Partial<RoleChangeRow>) => roleChangeLine(row(over), PEOPLE, GROUPS, ZONE);

describe("roleChangeLine", () => {
  it.each([
    ["leader_added", null, "Sam Ortiz became a leader of Young Families."],
    ["leader_removed", null, "Sam Ortiz stopped being a leader of Young Families."],
    ["permission_added", "members", "Sam Ortiz was given Manage members in Young Families."],
    ["permission_removed", "supper_club", "Sam Ortiz lost Manage Supper club in Young Families."],
    ["prayer_team_joined", null, "Sam Ortiz joined the prayer team of Young Families."],
    ["prayer_team_left", null, "Sam Ortiz left the prayer team of Young Families."],
  ] as const)("says what a %s row changed", (change, permission, text) => {
    expect(line({ change, permission }).text).toBe(text);
  });

  it.each([
    ["team_permission_added", null, "calendar", "The Events team of Young Families was given Manage calendar."],
    ["team_permission_removed", null, "calendar", "The Events team of Young Families lost Manage calendar."],
    ["team_joined", "sam", null, "Sam Ortiz now gets permissions from the Events team of Young Families."],
    ["team_left", "sam", null, "Sam Ortiz no longer gets permissions from the Events team of Young Families."],
  ] as const)("says what a %s row changed", (change, profile_id, permission, text) => {
    expect(line({ change, profile_id, permission, team_name: "Events" }).text).toBe(text);
  });

  it("does not say team twice for a team whose name ends with it", () => {
    expect(line({ change: "team_joined", team_name: "Care Team" }).text).toBe(
      "Sam Ortiz now gets permissions from the Care Team of Young Families.",
    );
  });

  it("says who did it and when, in the church's time zone", () => {
    expect(line({}).detail).toBe("By Dana Lee on Dec 10, 2026, 3:04 PM");
  });

  it.each([
    ["names nobody", null],
    ["names someone whose name could not be read", "gone"],
  ])("says the actor was not recorded when the row %s", (_case, actor_id) => {
    expect(line({ actor_id }).detail).toBe("Not recorded who did this · Dec 10, 2026, 3:04 PM");
  });

  it("never shows an id for a name it could not read", () => {
    const shown = line({ profile_id: "p-unknown", group_id: "g-unknown" });

    expect(shown.text).toBe("Someone became a leader of a group.");
  });

  it("still reads a kind of change added after this code", () => {
    expect(line({ change: "something_new" }).text).toBe("Sam Ortiz's role changed in Young Families.");
  });
});
