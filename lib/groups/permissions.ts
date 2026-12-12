import type { ActiveGroup } from "@/lib/groups/active";
import { Constants, type Database } from "@/lib/supabase/database.types";

// The parts of a leader's job a leader can give to a member, in the order of
// the database's group_permission enum. The database decides every write; these
// only decide what the app shows.
export const GROUP_PERMISSIONS = Constants.public.Enums.group_permission;

export type GroupPermission = Database["public"]["Enums"]["group_permission"];

export const PERMISSION_COPY: Record<GroupPermission, { name: string; label: string; description: string }> = {
  members: {
    name: "Members",
    label: "Manage members",
    description: "Add and remove members, answer requests to join, make invite links, and create and assign directory labels.",
  },
  calendar: {
    name: "Calendar",
    label: "Manage calendar",
    description: "Add, edit and delete events and calendars.",
  },
  announcements: {
    name: "Announcements",
    label: "Manage announcements",
    description: "Write, publish and delete announcements, and delete any comment on them.",
  },
  lessons: {
    name: "Lessons",
    label: "Manage lessons",
    description: "Add, edit and delete lessons and series.",
  },
  teams: {
    name: "Teams",
    label: "Manage teams",
    description: "Add teams, choose team leads and manage serving.",
  },
  supper_club: {
    name: "Supper club",
    label: "Manage Supper club",
    description: "Run Supper club for the group.",
  },
  prayer: {
    name: "Prayer",
    label: "Moderate prayer",
    description: "Delete whole-group prayer requests and comments.",
  },
  giving: {
    name: "Giving",
    label: "Manage giving",
    description: "Add, edit, retire and delete any of the group's giving funds and their payment methods.",
  },
};

/**
 * Whether the viewer holds the permission in this group. A leader's list holds
 * every permission, because it comes from the database's has_group_permission().
 */
export function can(group: Pick<ActiveGroup, "permissions">, permission: GroupPermission): boolean {
  return group.permissions.includes(permission);
}

/** For the leader-only parts: leaders, permissions, group settings, the prayer team switch. */
export function isGroupLeader(group: Pick<ActiveGroup, "role">): boolean {
  return group.role === "leader";
}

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
