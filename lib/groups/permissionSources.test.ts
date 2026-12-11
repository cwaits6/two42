import { describe, expect, it } from "vitest";
import { permissionSources, teamGivenPermissions, teamLabel } from "@/lib/groups/permissionSources";

describe("teamLabel", () => {
  it("adds team to a name that doesn't say it", () => {
    expect(teamLabel("Events")).toBe("Events team");
    expect(teamLabel("Prayer Team")).toBe("Prayer Team");
    expect(teamLabel("Team Events")).toBe("Team Events");
    expect(teamLabel("Steam")).toBe("Steam team");
  });
});

describe("permissionSources", () => {
  const events = { name: "Events", permissions: ["calendar", "announcements"] as const };
  const setup = { name: "Setup", permissions: ["calendar"] as const };

  it("names a permission the person was given", () => {
    expect(permissionSources(["calendar"], []).map((l) => l.text)).toEqual(["Calendar (given directly)"]);
  });

  it("names the team a permission comes from", () => {
    expect(permissionSources([], [events]).map((l) => l.text)).toEqual([
      "Calendar (from Events team)",
      "Announcements (from Events team)",
    ]);
  });

  it("names every source of a permission, the person's own first, then teams by name", () => {
    expect(permissionSources(["calendar", "giving"], [setup, events])).toEqual([
      { permission: "calendar", text: "Calendar (given directly, from Events team, from Setup team)" },
      { permission: "announcements", text: "Announcements (from Events team)" },
      { permission: "giving", text: "Giving (given directly)" },
    ]);
  });

  it("is empty for someone with nothing", () => {
    expect(permissionSources([], [{ name: "Greeters", permissions: [] }])).toEqual([]);
  });
});

describe("teamGivenPermissions", () => {
  it("lists each permission once, in list order", () => {
    expect(
      teamGivenPermissions([
        { name: "A", permissions: ["announcements", "calendar"] },
        { name: "B", permissions: ["calendar", "members"] },
      ]),
    ).toEqual(["members", "calendar", "announcements"]);
  });
});
