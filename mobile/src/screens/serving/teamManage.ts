import type { ServingTeamRow, TeamRosterPerson } from "@/data/servingBackend";
import { teamRosterAccess } from "@/shared/teamPermissions";

export type RosterAccess = "full" | "non-leads" | null;

export const PERMISSION_TEAM_LINE = "Only a leader changes who is on a team that gives permissions.";
export const PERMISSION_TEAM_UNREAD =
  "Couldn't check whether this team gives permissions. Reload the page to change who is on this team.";

/** What a team's own page offers a team lead, a leader or anyone with Manage teams, as the web's team page decides it. */
export function teamPageTools(viewer: {
  isLeader: boolean;
  managesTeams: boolean;
  isTeamLead: boolean;
  /** The group's prayer team id; undefined when it couldn't be read. */
  prayerTeamId: string | null | undefined;
  /** The group's teams that give permissions; undefined when they couldn't be read. */
  permissionTeamIds: string[] | undefined;
  teamId: string;
  signUpsOn: boolean;
}): {
  /** Team settings, and Email the team while sign-ups are on. */
  canManage: boolean;
  canManageRoster: boolean;
  /** Putting someone on a date, or changing who is on a date a leader filled. */
  canAssign: boolean;
  /** Why someone with Manage teams, or the team's lead, has no roster here; null when they have one. */
  noRosterLine: string | null;
} {
  const canManage = viewer.managesTeams || viewer.isTeamLead;
  const isPrayerTeam = viewer.prayerTeamId === undefined ? undefined : viewer.prayerTeamId === viewer.teamId;
  const carriesPermissions = viewer.permissionTeamIds?.includes(viewer.teamId);
  const canManageRoster =
    teamRosterAccess({
      isLeader: viewer.isLeader,
      managesTeams: viewer.managesTeams,
      isTeamLead: viewer.isTeamLead,
      isPrayerTeam,
      carriesPermissions,
    }) !== null;
  const permissionLine = carriesPermissions === undefined ? PERMISSION_TEAM_UNREAD : carriesPermissions ? PERMISSION_TEAM_LINE : null;
  return {
    canManage,
    canManageRoster,
    canAssign: canManageRoster && viewer.signUpsOn,
    noRosterLine:
      canManage && !canManageRoster && permissionLine
        ? permissionLine
        : viewer.managesTeams && !canManageRoster
          ? viewer.prayerTeamId === undefined
            ? "Couldn't check which team is the prayer team. Reload the page to change who is on this team."
            : "Only a leader or the team's lead changes who is on the prayer team."
          : null,
  };
}

/** The Teams page's roster rights for one team. */
export function teamsPageAccess(
  viewer: {
    isLeader: boolean;
    managesTeams: boolean;
    ledTeamIds: string[];
    prayerTeamId: string | null | undefined;
    permissionTeamIds: string[] | undefined;
  },
  teamId: string,
): RosterAccess {
  return teamRosterAccess({
    isLeader: viewer.isLeader,
    managesTeams: viewer.managesTeams,
    isTeamLead: viewer.ledTeamIds.includes(teamId),
    isPrayerTeam: viewer.prayerTeamId === undefined ? undefined : teamId === viewer.prayerTeamId,
    carriesPermissions: viewer.permissionTeamIds?.includes(teamId),
  });
}

/**
 * Only a leader deletes the prayer team or a team that gives permissions, or
 * any team while either of those can't be read.
 */
export function canDeleteTeam(
  viewer: { isLeader: boolean; prayerTeamId: string | null | undefined; permissionTeamIds: string[] | undefined },
  teamId: string,
): boolean {
  if (viewer.isLeader) return true;
  if (viewer.prayerTeamId === undefined || viewer.permissionTeamIds === undefined) return false;
  return teamId !== viewer.prayerTeamId && !viewer.permissionTeamIds.includes(teamId);
}

/** The place a new team takes: after every other. */
export function nextTeamOrder(teams: Pick<ServingTeamRow, "display_order">[]): number {
  return teams.length > 0 ? Math.max(...teams.map((t) => t.display_order)) + 1 : 0;
}

/** What a roster row offers. A team lead works from the app, so only someone who can sign in is made one. */
export function rosterRowActions(
  access: RosterAccess,
  leadToggles: boolean,
  member: TeamRosterPerson & { is_leader: boolean },
): { lead: "make" | "remove" | null; remove: boolean } {
  if (access === null) return { lead: null, remove: false };
  const full = access === "full";
  const lead =
    leadToggles && full && (member.has_login || member.is_leader) ? (member.is_leader ? "remove" : "make") : null;
  return { lead, remove: full && leadToggles ? true : !member.is_leader };
}

/** "2 on this team are not visible to you." */
export function hiddenLine(count: number): string | null {
  if (count <= 0) return null;
  return `${count} on this team ${count === 1 ? "is" : "are"} not visible to you.`;
}

/** Matches a person by any of their names, as the web's roster search does. */
export function matchesQuery(person: TeamRosterPerson, name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [name, person.first_name, person.last_name, person.preferred_name].filter(Boolean).join(" ").toLowerCase().includes(q);
}
