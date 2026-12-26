import type { DirectoryRead, GroupMembership } from "@/data/types";
import type { MemberDates } from "@/shared/memberSince";
import {
  directoryScopeOptions,
  scopeFamilies,
  scopeMembers,
  type DirectoryScope,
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

/** The people and households a scope shows; a household with no one to show is left out. */
export function scopedDirectory(directory: DirectoryRead, scope: DirectoryScope, membershipIds: string[]) {
  return {
    people: scopeMembers(directory.people, scope, directory.rosters, membershipIds),
    households: scopeFamilies(directory.households, scope, directory.rosters, membershipIds).filter(
      (household) => household.people.length > 0,
    ),
  };
}

/**
 * Where an opened row of the directory leads. The key is `kind:id`, with the group as a third part
 * for a person opened from that group's roster on Groups.
 * `group` turns on the member actions that group allows; `from` names a group in a saved contact;
 * `scope` shows the person's dates in the one group the directory is on; a roster on Groups carries
 * it only when its group is that one.
 */
export function directoryOpenPath(
  key: string,
  at: { pageGroupId: string; membersView: boolean; scopedGroupId: string | null; churchWide: boolean },
): string {
  const [kind, id, rosterGroupId] = key.split(":");
  const path = `/g/${at.pageGroupId}/directory/${kind}/${id}`;
  if (kind === "roster") return path;
  const unscoped = at.churchWide ? `${path}?churchWide=1` : path;
  // A household screen passes the scope on to the people it opens.
  if (kind === "household") {
    return at.scopedGroupId ? `${path}?from=${at.scopedGroupId}&scope=${at.scopedGroupId}` : unscoped;
  }
  if (rosterGroupId) {
    const scoped = rosterGroupId === at.scopedGroupId ? `&scope=${rosterGroupId}` : "";
    return `${path}?from=${rosterGroupId}${scoped}`;
  }
  if (at.membersView && at.scopedGroupId) return `${path}?group=${at.scopedGroupId}&scope=${at.scopedGroupId}`;
  if (at.scopedGroupId) return `${path}?from=${at.scopedGroupId}&scope=${at.scopedGroupId}`;
  return unscoped;
}

/** The dates on a person shown beside the list: none for one opened from another group's roster. */
export function paneDates(
  dates: Record<string, MemberDates>,
  personId: string,
  rosterGroupId: string | undefined,
  scopedGroupId: string | null,
): MemberDates | undefined {
  return rosterGroupId && rosterGroupId !== scopedGroupId ? undefined : dates[personId];
}
