import type { GroupPermission } from "@/data/groupPermissions";
import type { PermissionPerson } from "@/data/groupSettingsBackend";
import { permissionSources, teamGivenPermissions } from "@/shared/permissionSources";
import { permissionSummary } from "@/shared/roleShortcuts";

/**
 * Who is listed with their permissions, their own or a team's, and who can be given their first.
 * Someone whose only permissions come from a team is in both: listed, and still without any of
 * their own.
 */
export function splitPeople(people: readonly PermissionPerson[]): { holders: PermissionPerson[]; candidates: PermissionPerson[] } {
  return {
    holders: people.filter((p) => p.permissions.length > 0 || teamGivenPermissions(p.teams).length > 0),
    candidates: people.filter((p) => p.permissions.length === 0),
  };
}

/** A person's row: each permission with where it comes from, one to a line. */
export function sourcesDetail(person: Pick<PermissionPerson, "permissions" | "teams">): string {
  return permissionSources(person.permissions, person.teams)
    .map((line) => line.text)
    .join("\n");
}

/** What the editor lists as coming from teams, which it cannot change. */
export function teamLines(person: Pick<PermissionPerson, "teams">): string[] {
  return permissionSources([], person.teams).map((line) => line.text);
}

/** A new person with nothing ticked would save nothing, so there is nothing to confirm yet. */
export function canSave(editing: boolean, chosen: boolean, ticked: number): boolean {
  return chosen && (editing || ticked > 0);
}

export function tickedLine(ticks: ReadonlySet<GroupPermission>): string {
  return ticks.size === 0 ? "Nothing ticked yet." : `Ticked: ${permissionSummary(ticks)}`;
}
