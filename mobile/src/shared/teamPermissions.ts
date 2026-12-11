// Copied from lib/groups/permissions.ts in the web app; keep the two in step.

/**
 * Who in the group may change a team's roster. Never grants more than
 * can_change_team_members(), but leaves out its church-admin arm, so a church
 * admin without Manage teams is offered no roster here.
 * "full" adds, removes and changes leads; "non-leads" (a team lead without
 * the wider right) changes only rows that aren't leads. The prayer team's
 * roster is a group leader's, not Manage teams'. `isPrayerTeam` undefined
 * means it couldn't be read, so the team is treated as the prayer team.
 * A seat on a team that carries permissions hands them out, so its roster is
 * the group leader's alone, its lead included. `carriesPermissions` undefined
 * means it couldn't be read, so the team is treated as carrying some.
 */
export function teamRosterAccess(viewer: {
  isLeader: boolean;
  managesTeams: boolean;
  isTeamLead: boolean;
  isPrayerTeam: boolean | undefined;
  carriesPermissions: boolean | undefined;
}): "full" | "non-leads" | null {
  if (viewer.carriesPermissions !== false) return viewer.isLeader ? "full" : null;
  const full = viewer.isPrayerTeam === false ? viewer.managesTeams : viewer.isLeader;
  if (full) return "full";
  return viewer.isTeamLead ? "non-leads" : null;
}
