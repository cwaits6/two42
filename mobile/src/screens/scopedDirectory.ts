import type { DirectoryRead, GroupMembership } from "@/data/types";
import {
  directoryScopeOptions,
  scopeFamilies,
  scopeMembers,
  type DirectoryScope,
  type GroupRosters,
  type ScopeOption,
} from "@/shared/directoryScope";

/** The "Show people from" options, and the scope in force: the chosen one while it is still offered. */
export function scopeChoice(input: {
  memberships: GroupMembership[];
  activeGroupId: string;
  orgVisible: boolean;
  orgName: string;
  chosen: string | null;
}): { options: ScopeOption[]; scope: DirectoryScope; showControl: boolean } {
  const { options, defaultScope, showControl } = directoryScopeOptions({
    memberships: input.memberships.map((g) => ({ id: g.groupId, name: g.name })),
    activeGroupId: input.activeGroupId,
    orgVisible: input.orgVisible,
    orgName: input.orgName,
  });
  const chosen = options.find((option) => option.value === input.chosen);
  return { options, scope: chosen?.scope ?? defaultScope, showControl };
}

export function groupRosters(directory: Pick<DirectoryRead, "rosters">): GroupRosters {
  return Object.fromEntries(Object.entries(directory.rosters).map(([id, people]) => [id, new Set(people)]));
}

/** The people and households a scope shows; a household with no one to show is left out. */
export function scopedDirectory(directory: DirectoryRead, scope: DirectoryScope, membershipIds: string[]) {
  const rosters = groupRosters(directory);
  return {
    people: scopeMembers(directory.people, scope, rosters, membershipIds),
    households: scopeFamilies(directory.households, scope, rosters, membershipIds).filter(
      (household) => household.people.length > 0,
    ),
  };
}
