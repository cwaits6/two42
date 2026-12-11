// Copied from lib/groups/permissionSources.ts in the web app; keep the two in step.
import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";

import { PERMISSION_COPY } from "./permissions";

/** A team someone is on, with the permissions its members get. */
export type PermissionTeam = { name: string; permissions: readonly GroupPermission[] };

/** "Events" reads as "Events team"; a name that already says team is left alone. */
export function teamLabel(name: string): string {
  const trimmed = name.trim();
  return /\bteam\b/i.test(trimmed) ? trimmed : `${trimmed} team`;
}

/**
 * Where each of a person's permissions comes from, one line a permission in
 * the order of the permissions list: "Calendar (given directly)",
 * "Calendar (from Events team)", or both when both give it.
 */
export function permissionSources(
  direct: Iterable<GroupPermission>,
  teams: readonly PermissionTeam[],
): { permission: GroupPermission; text: string }[] {
  const own = new Set(direct);
  const sorted = [...teams].sort((a, b) => a.name.localeCompare(b.name));
  return GROUP_PERMISSIONS.flatMap((permission) => {
    const sources = [
      ...(own.has(permission) ? ["given directly"] : []),
      ...sorted.filter((team) => team.permissions.includes(permission)).map((team) => `from ${teamLabel(team.name)}`),
    ];
    if (sources.length === 0) return [];
    return [{ permission, text: `${PERMISSION_COPY[permission].name} (${sources.join(", ")})` }];
  });
}

/** Every permission the teams give, once each, in the order of the permissions list. */
export function teamGivenPermissions(teams: readonly PermissionTeam[]): GroupPermission[] {
  return GROUP_PERMISSIONS.filter((permission) => teams.some((team) => team.permissions.includes(permission)));
}
