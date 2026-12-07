import type { Membership } from "@/data/peopleBackend";
import { managesMembers } from "@/data/peopleBackend";
import type { GroupMembership } from "@/data/types";

export type MemberActionsFor = {
  /** Edit member: details of a member without an account, a leader's role change, and labels. */
  edit: boolean;
  remove: boolean;
  /** Why the viewer can't remove themselves, when the rule would otherwise let them. */
  selfNote: string | null;
};

const NONE: MemberActionsFor = { edit: false, remove: false, selfNote: null };

/**
 * The web Members tab's rules: the Members permission adds, removes and labels; a leader alone
 * changes roles and removes a leader; without leadership Edit only applies labels and sets the
 * details of a member without an account; no one removes themselves.
 */
export function memberActions(input: {
  group: Pick<GroupMembership, "isLeader" | "permissions">;
  viewerId: string;
  membership: Membership | undefined;
  noAccount: boolean;
  labelCount: number;
}): MemberActionsFor {
  const { group, viewerId, membership, noAccount, labelCount } = input;
  if (!managesMembers(group) || !membership) return NONE;
  const removable = group.isLeader || membership.role !== "leader";
  const self = membership.profileId === viewerId;
  return {
    edit: group.isLeader || noAccount || labelCount > 0,
    remove: removable && !self,
    selfNote:
      removable && self
        ? group.isLeader
          ? "Another leader can remove you."
          : "A leader, or another member with Manage members, can remove you."
        : null,
  };
}

/** Whether Edit member offers the role: a leader, for someone with an account. */
export function changesRole(group: Pick<GroupMembership, "isLeader">, noAccount: boolean): boolean {
  return group.isLeader && !noAccount;
}
