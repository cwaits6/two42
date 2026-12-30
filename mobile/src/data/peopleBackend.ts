import type { ExpiryPreset, UsePreset } from "@/shared/invites";
import type { MemberDates, MemberSince, MemberSinceErrors } from "@/shared/memberSince";
import type { WithoutAccountDraft, WithoutAccountErrors } from "@/shared/memberWithoutAccount";

import type { WriteResult } from "./backend";
import type { ToDoItem } from "./toDoItem";
import type { GroupMembership, Viewer } from "./types";

/** One row of pending_group_join_requests(); `email` is null when the requester hides it. */
export type JoinRequest = {
  id: string;
  created_at: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  email: string | null;
  /** The request came through an invite link that asks first. */
  from_invite?: boolean;
};

/** Someone new to two42 waiting on an invite link that asks first: pending_group_access_requests(). */
export type NewPersonRequest = {
  id: string;
  created_at: string;
  name: string;
  email: string;
};

export type JoinRequestsRead = {
  requests: JoinRequest[];
  newPeople: NewPersonRequest[];
  /** The empty list's sentence, worded by the group's join policy. */
  emptyText: string;
};

/**
 * `gone` marks a request already decided elsewhere, which leaves the list;
 * `changed` one that changed since the list was read, which is read again.
 */
export type ReviewResult = { ok: true } | { ok: false; message: string; gone: boolean; changed?: boolean };

export type InviteLink = {
  id: string;
  token: string;
  /** People who use it wait in Requests for a leader. */
  requires_approval: boolean;
  created_at: string;
  expires_at: string | null;
  max_uses: number | null;
  revoked_at: string | null;
  uses: number;
  /** Null when the creator can't be read, which the page words as "a leader". */
  creator: { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null } | null;
};

export type InviteAdded = { ok: true; invite: InviteLink } | { ok: false; message: string };
/** How a leader's decision on someone new to two42 ended: the setup link mailed, a church admin next, or declined. */
export type NewPersonReviewed =
  | { ok: true; outcome: "signup_sent" | "church_admin" | "declined" }
  | { ok: false; message: string; gone: boolean };
export type InviteRevoked = { ok: true; revokedAt: string } | { ok: false; message: string };

export type GroupLabel = { id: string; name: string; color: string | null };
export type GroupLabelCount = GroupLabel & { members: number };

/** A refused label save; `field` puts the message under the name. */
export type LabelSaved = { ok: true } | { ok: false; message: string; field?: "name" };

export type MemberRole = "leader" | "member";
/** A refused label change names the labels that did change, so the next Save sends only the rest. */
export type LabelsSet = { ok: true } | { ok: false; message: string; added: string[]; removed: string[] };
export type Membership = { id: string; profileId: string; role: MemberRole };

/** What the Directory's member actions read about one group. */
export type MemberAdmin = {
  memberships: Membership[];
  labels: GroupLabel[];
  /** Label ids per profile id. */
  applied: Record<string, string[]>;
  /** People the viewer can read who have no two42 account. */
  noAccount: string[];
};

/**
 * `added` says whether the person is in the group; `errors` can come with it when only a contact detail was refused.
 * `id` is the new person, once added. `unknown` marks an add that got no answer, which may have landed.
 */
export type WithoutAccountAdded = { added: boolean; id?: string; unknown?: true; errors: WithoutAccountErrors | null };

/** A refused Member since save; `errors` puts the message under the part of the date to correct. */
export type MemberSinceSaved = { ok: true } | { ok: false; message: string; errors?: MemberSinceErrors };

export type PeopleBackend = {
  /** Home's To do, under the web's rules for leaders and team leads. */
  groupToDo(viewer: Viewer, group: GroupMembership): Promise<ToDoItem[]>;
  joinRequests(viewer: Viewer, groupId: string): Promise<JoinRequestsRead>;
  reviewJoinRequest(requestId: string, approve: boolean): Promise<ReviewResult>;
  /** Through the web route, which mails the setup link when the approval lets them in. */
  reviewNewPersonRequest(groupId: string, requestId: string, approve: boolean): Promise<NewPersonReviewed>;
  /** The group's invite links, newest first, with how often each was used. */
  inviteLinks(viewer: Viewer, groupId: string): Promise<InviteLink[]>;
  addInviteLink(viewer: Viewer, groupId: string, expiry: ExpiryPreset, uses: UsePreset, askFirst: boolean): Promise<InviteAdded>;
  /** Turns "Ask before letting people in" on or off for a live link. */
  setInviteAskFirst(groupId: string, inviteId: string, askFirst: boolean): Promise<WriteResult>;
  revokeInviteLink(inviteId: string): Promise<InviteRevoked>;
  groupLabels(viewer: Viewer, groupId: string): Promise<GroupLabelCount[]>;
  addLabel(viewer: Viewer, groupId: string, name: string, color: string | null): Promise<LabelSaved>;
  saveLabel(viewer: Viewer, groupId: string, labelId: string, name: string, color: string | null): Promise<LabelSaved>;
  deleteLabel(viewer: Viewer, groupId: string, labelId: string): Promise<WriteResult>;
  memberAdmin(viewer: Viewer, groupId: string): Promise<MemberAdmin>;
  addGroupMember(viewer: Viewer, groupId: string, profileId: string): Promise<WriteResult>;
  addMemberWithoutAccount(groupId: string, draft: WithoutAccountDraft): Promise<WithoutAccountAdded>;
  /** Emails a member without an account the link that sets up their account. */
  inviteMemberWithoutAccount(groupId: string, profileId: string, email: string): Promise<WriteResult>;
  /**
   * Saves the name, email and phone of a member without an account; null once saved. `nameOnly` is for a
   * form that did not show the email and phone: they are neither sent nor changed.
   */
  saveMemberWithoutAccount(
    groupId: string,
    profileId: string,
    draft: WithoutAccountDraft,
    nameOnly: boolean,
  ): Promise<WithoutAccountErrors | null>;
  setMemberRole(viewer: Viewer, groupId: string, membershipId: string, role: MemberRole): Promise<WriteResult>;
  /** Applies and removes labels on one member; the first refusal is the message. */
  setMemberLabels(viewer: Viewer, groupId: string, membershipId: string, add: string[], remove: string[]): Promise<LabelsSet>;
  /** Applies one label to several members, or removes it from them when `on` is false. */
  labelMembers(viewer: Viewer, groupId: string, membershipIds: string[], labelId: string, on: boolean): Promise<WriteResult>;
  removeGroupMember(viewer: Viewer, groupId: string, membershipId: string): Promise<WriteResult>;
  /**
   * Each person's dates in one group, by profile id. Empty for a viewer who is not in the group; no entry
   * for someone who hides their details; who set a date and Joined two42 only for the group's leaders.
   */
  groupDates(viewer: Viewer, groupId: string): Promise<Record<string, MemberDates>>;
  /** The viewer's own Member since by group id; null where there is no date. */
  ownMemberSince(viewer: Viewer): Promise<Record<string, MemberSince | null>>;
  /** Sets, changes or clears (null) one person's Member since in one group. */
  saveMemberSince(viewer: Viewer, groupId: string, profileId: string, date: MemberSince | null): Promise<MemberSinceSaved>;
};

/** Whoever holds the group's Members permission; a leader holds every permission. */
export function managesMembers(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("members");
}
