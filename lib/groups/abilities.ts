import type { ActiveGroup } from "@/lib/groups/active";

// The parts of a leader's job a leader can give to a member. Mirrors the check
// constraint on group_member_abilities.ability. The database decides every
// write; these only decide what the app shows.
export const GROUP_ABILITIES = [
  "members",
  "calendar",
  "announcements",
  "lessons",
  "teams",
  "supper_club",
  "prayer",
  "giving",
] as const;

export type GroupAbility = (typeof GROUP_ABILITIES)[number];

export const ABILITY_COPY: Record<GroupAbility, { name: string; label: string; description: string }> = {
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
    description: "Write, publish and delete announcements.",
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
    description: "Edit or delete whole-group prayer requests and comments.",
  },
  giving: {
    name: "Giving",
    label: "Manage giving",
    description: "Add, edit, retire and delete any of the group's giving funds and their payment methods.",
  },
};

export function isGroupAbility(value: string): value is GroupAbility {
  return (GROUP_ABILITIES as readonly string[]).includes(value);
}

/**
 * Whether the viewer holds the ability in this group. A leader's list holds
 * every ability, because it comes from the database's has_group_ability().
 */
export function can(group: Pick<ActiveGroup, "abilities">, ability: GroupAbility): boolean {
  return group.abilities.includes(ability);
}

/** For the leader-only parts: leaders, abilities, group settings, the prayer team switch. */
export function isGroupLeader(group: Pick<ActiveGroup, "role">): boolean {
  return group.role === "leader";
}
