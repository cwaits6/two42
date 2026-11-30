import { describe, expect, it } from "vitest";
import { teamRosterAccess } from "@/lib/groups/permissions";

const viewer = { isLeader: false, managesTeams: false, isTeamLead: false };

describe("teamRosterAccess", () => {
  it("gives Manage teams any team but the prayer team", () => {
    expect(teamRosterAccess({ ...viewer, managesTeams: true, isPrayerTeam: false })).toBe("full");
    expect(teamRosterAccess({ ...viewer, managesTeams: true, isPrayerTeam: true })).toBeNull();
  });

  it("gives the prayer team's roster to a leader, and its non-lead rows to its lead", () => {
    expect(teamRosterAccess({ ...viewer, isLeader: true, isPrayerTeam: true })).toBe("full");
    expect(teamRosterAccess({ ...viewer, isTeamLead: true, isPrayerTeam: true })).toBe("non-leads");
    expect(teamRosterAccess({ ...viewer, managesTeams: true, isTeamLead: true, isPrayerTeam: true })).toBe(
      "non-leads",
    );
  });

  it("treats a team as the prayer team when that couldn't be read", () => {
    expect(teamRosterAccess({ ...viewer, managesTeams: true, isPrayerTeam: undefined })).toBeNull();
    expect(teamRosterAccess({ ...viewer, isTeamLead: true, isPrayerTeam: undefined })).toBe("non-leads");
  });

  it("gives nothing to a member who neither leads the team nor manages teams", () => {
    expect(teamRosterAccess({ ...viewer, isPrayerTeam: false })).toBeNull();
  });
});
