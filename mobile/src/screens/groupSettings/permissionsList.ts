import type { GroupPermission } from "@/data/groupPermissions";
import type { PermissionPerson } from "@/data/groupSettingsBackend";
import { permissionSummary } from "@/shared/roleShortcuts";

/** Who is listed with their permissions, and who can be given their first. */
export function splitPeople(people: readonly PermissionPerson[]): { holders: PermissionPerson[]; candidates: PermissionPerson[] } {
  return {
    holders: people.filter((p) => p.permissions.length > 0),
    candidates: people.filter((p) => p.permissions.length === 0),
  };
}

/** A new person with nothing ticked would save nothing, so there is nothing to confirm yet. */
export function canSave(editing: boolean, chosen: boolean, ticked: number): boolean {
  return chosen && (editing || ticked > 0);
}

export function tickedLine(ticks: ReadonlySet<GroupPermission>): string {
  return ticks.size === 0 ? "Nothing ticked yet." : `Ticked: ${permissionSummary(ticks)}`;
}
