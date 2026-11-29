import { describe, expect, it } from "vitest";
import { GROUP_ABILITIES } from "@/lib/groups/abilities";
import { abilitySummary, addRole, ROLE_SHORTCUTS } from "@/lib/groups/roleShortcuts";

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
