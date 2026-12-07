// Copied from lib/groups/roleShortcuts.ts in the web app; keep the two in step.
import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";

import { PERMISSION_COPY } from "./permissions";

// Roles are shortcuts that tick permissions in the Permissions section. They are
// never stored, and no policy or behavior may key on a role name: the database
// knows only permissions, so this list changes without a migration.
export const ROLE_SHORTCUTS: readonly { name: string; permissions: readonly GroupPermission[] }[] = [
  { name: "Co-leader", permissions: GROUP_PERMISSIONS },
  { name: "Event planner", permissions: ["calendar", "announcements"] },
  { name: "Welcomer", permissions: ["members"] },
  { name: "Teacher", permissions: ["lessons", "announcements"] },
  { name: "Serving coordinator", permissions: ["teams"] },
  { name: "Supper club coordinator", permissions: ["supper_club", "calendar"] },
  { name: "Prayer moderator", permissions: ["prayer"] },
  { name: "Communications", permissions: ["announcements"] },
  { name: "Treasurer", permissions: ["giving"] },
];

/** Choosing a role adds its ticks to the ones already there. */
export function addRole(ticks: Iterable<GroupPermission>, role: string): Set<GroupPermission> {
  const next = new Set(ticks);
  for (const permission of ROLE_SHORTCUTS.find((r) => r.name === role)?.permissions ?? []) next.add(permission);
  return next;
}

/**
 * A role the ticks match (shown pressed) is taken back off: its permissions go,
 * except those another matching role still needs. Any other role is added.
 */
export function toggleRole(ticks: Iterable<GroupPermission>, role: string): Set<GroupPermission> {
  const held = new Set(ticks);
  const matched = matchingRoles(held);
  if (!matched.includes(role)) return addRole(held, role);
  const kept = new Set(
    ROLE_SHORTCUTS.filter((r) => r.name !== role && matched.includes(r.name)).flatMap((r) => r.permissions),
  );
  for (const permission of ROLE_SHORTCUTS.find((r) => r.name === role)?.permissions ?? []) {
    if (!kept.has(permission)) held.delete(permission);
  }
  return held;
}

function sameSet(a: ReadonlySet<GroupPermission>, b: ReadonlySet<GroupPermission>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

/**
 * The fewest role names whose ticks together match these exactly, in list
 * order, or none. Every permission is Co-leader.
 */
export function matchingRoles(ticks: Iterable<GroupPermission>): string[] {
  const held = new Set(ticks);
  if (held.size === 0) return [];
  if (held.size === GROUP_PERMISSIONS.length) return [ROLE_SHORTCUTS[0].name];

  const roles = ROLE_SHORTCUTS.slice(1);
  let best: number[] | null = null;
  for (let mask = 1; mask < 1 << roles.length; mask++) {
    const picked = roles.flatMap((_, i) => (mask & (1 << i) ? [i] : []));
    if (best && picked.length >= best.length) continue;
    const union = new Set(picked.flatMap((i) => roles[i].permissions));
    if (sameSet(union, held)) best = picked;
  }
  return best ? best.map((i) => roles[i].name) : [];
}

/**
 * What a person's row says: the role names their ticks match exactly, joined
 * with " · "; otherwise their permission names.
 */
export function permissionSummary(ticks: Iterable<GroupPermission>): string {
  const held = new Set(ticks);
  const roles = matchingRoles(held);
  if (roles.length > 0) return roles.join(" · ");
  return [...held]
    .map((permission) => PERMISSION_COPY[permission].name)
    .sort((a, b) => a.localeCompare(b))
    .join(", ");
}
