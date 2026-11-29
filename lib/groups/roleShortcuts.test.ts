import { describe, expect, it } from "vitest";
import { GROUP_ABILITIES } from "@/lib/groups/abilities";
import { abilitySummary, addRole, matchingRoles, ROLE_SHORTCUTS, toggleRole } from "@/lib/groups/roleShortcuts";

describe("addRole", () => {
  it("adds a role's ticks to the ones already there", () => {
    const ticks = addRole(addRole([], "Event planner"), "Welcomer");
    expect([...ticks].sort()).toEqual(["announcements", "calendar", "members"]);
  });

  it("leaves the ticks alone for a name that is not a role", () => {
    expect([...addRole(["giving"], "Host")]).toEqual(["giving"]);
  });
});

describe("abilitySummary", () => {
  it("names every ability Co-leader", () => {
    expect(abilitySummary(GROUP_ABILITIES)).toBe("Co-leader");
  });

  it("names a single matching role", () => {
    expect(abilitySummary(["announcements", "calendar"])).toBe("Event planner");
    expect(abilitySummary(["giving"])).toBe("Treasurer");
  });

  it("joins the roles that together match exactly, in list order", () => {
    expect(abilitySummary(["members", "calendar", "announcements"])).toBe("Event planner · Welcomer");
  });

  it("prefers fewer roles", () => {
    expect(abilitySummary(["lessons", "announcements"])).toBe("Teacher");
  });

  it("falls back to the ability names when no roles match exactly", () => {
    expect(abilitySummary(["members", "calendar"])).toBe("Calendar, Members");
  });

  it("says nothing for no abilities", () => {
    expect(abilitySummary([])).toBe("");
  });

  it("never calls the Supper club role a host", () => {
    expect(ROLE_SHORTCUTS.map((r) => r.name).join(" ")).not.toMatch(/host/i);
  });
});

describe("matchingRoles", () => {
  it("names the roles whose ticks match exactly, and none for a partial or extra tick", () => {
    expect(matchingRoles(["calendar", "announcements"])).toEqual(["Event planner"]);
    expect(matchingRoles(["calendar"])).toEqual([]);
    expect(matchingRoles(["calendar", "announcements", "giving"])).toEqual(["Event planner", "Treasurer"]);
    expect(matchingRoles([])).toEqual([]);
    expect(matchingRoles(GROUP_ABILITIES)).toEqual(["Co-leader"]);
  });
});

describe("toggleRole", () => {
  it("adds a role the ticks don't match", () => {
    expect([...toggleRole(["members"], "Treasurer")].sort()).toEqual(["giving", "members"]);
  });

  it("takes a pressed role back off, keeping what another pressed role needs", () => {
    const ticks = addRole(addRole([], "Event planner"), "Teacher");
    expect(matchingRoles(ticks)).toEqual(["Event planner", "Teacher"]);
    expect([...toggleRole(ticks, "Event planner")].sort()).toEqual(["announcements", "lessons"]);
  });

  it("clears every tick when Co-leader is taken back off", () => {
    expect(toggleRole(addRole([], "Co-leader"), "Co-leader").size).toBe(0);
  });
});
