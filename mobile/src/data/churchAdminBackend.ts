import type { InvitePersonErrors, InvitePersonInput } from "@/shared/inviteForm";
import type { WaitingFamilyRequest } from "@/shared/familyLinks";
import type { NameParts } from "@/shared/names";

import type { LeaderRoster } from "@/shared/groupLeaders";

import type { WriteResult } from "./backend";
import type { ChurchGroup, ChurchGroupRow } from "./churchAdminGroups";
import type { MemberDeleted, MemberDeletionReview } from "./churchAdminDeletion";
import type { JoinRequest, ReviewResult } from "./peopleBackend";
import type { FamilyMemberRelationship, OwnProfile, ProfileUpdate, UserRole, Viewer } from "./types";

/** The profile columns the Members list shows; the address comes from admin_member_emails(). */
export type Profile = NameParts & { id: string; email: string | null; role: UserRole };

/** An access request as Requests and the Members list read it; never its signup token. */
/** `group_id` is set on a request made through a group's invite link. */
export type AccessRequest = {
  id: string;
  name: string;
  email: string;
  message: string | null;
  created_at: string;
  group_id?: string | null;
};

export type ChurchGroupRequest = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  requester: NameParts | null;
};

export type ChurchJoinRequest = JoinRequest & { group: { id: string; name: string } };

/** Each kind is null when its own read failed, so the others still show. */
export type ChurchRequests = {
  access: AccessRequest[] | null;
  group: ChurchGroupRequest[] | null;
  join: ChurchJoinRequest[] | null;
  /** Family requests that wait for a member without an account. */
  family: WaitingFamilyRequest[] | null;
  /** The church's count as the menu reads it; null when it couldn't be counted. */
  waiting: number | null;
  /** The reference each failed kind was logged under, for its failed state. */
  failed: Partial<Record<"access" | "group" | "join" | "family", string>>;
};

export type ChurchMember = Pick<Profile, "id" | "first_name" | "last_name" | "preferred_name" | "suffix" | "email" | "role"> & {
  has_login: boolean;
};

/** Everyone in the church, and the invites still waiting on a sign-up. */
export type ChurchPeople = { members: ChurchMember[]; invited: Pick<AccessRequest, "id" | "name" | "email">[] };

export type ChurchMemberDetail = {
  profile: OwnProfile;
  role: UserRole;
  email: string | null;
  hasLogin: boolean;
  /** How many church admins the church has; an unknown count reads as one, the stricter lock. */
  adminCount: number;
  /** The person's household address, which decides whether the form offers its own. */
  household: { address_line1: string | null; city: string | null } | null;
};

export type HouseholdChoice = { id: string; family_name: string };

/** Where a church admin's save puts someone, and how they are related there. */
export type MemberPlace = { family_id?: string | null; relationship?: FamilyMemberRelationship };

/** A church admin's save of someone's profile: their email and household too. */
export type MemberSave = ProfileUpdate & MemberPlace & { email?: string | null };

/** The listing a member without an account is the same person as: they go in its household, and the listing becomes theirs. */
export type SamePerson = { listingId: string; householdId: string; relationship: FamilyMemberRelationship };

/** `field` puts the message under that field instead of at the end of the form. */
export type MemberSaved = { ok: true } | { ok: false; message: string; field?: "email" };

export type InviteSent = { ok: true } | { ok: false; message: string | null; fieldErrors?: InvitePersonErrors };

export type ChurchAdminBackend = {
  /** Requests waiting on a church admin across the church; null when any count failed. */
  churchRequestsWaiting(viewer: Viewer): Promise<number | null>;
  churchRequests(viewer: Viewer): Promise<ChurchRequests>;
  /** Approves through the web route, which emails the invite and takes the approval back if it can't. */
  approveAccessRequest(request: AccessRequest): Promise<ReviewResult>;
  declineAccessRequest(viewer: Viewer, requestId: string): Promise<ReviewResult>;
  approveGroupRequest(requestId: string): Promise<ReviewResult>;
  declineGroupRequest(viewer: Viewer, requestId: string): Promise<ReviewResult>;
  churchPeople(viewer: Viewer): Promise<ChurchPeople>;
  /** Null when the church has no such person. */
  churchMember(viewer: Viewer, memberId: string): Promise<ChurchMemberDetail | null>;
  churchHouseholds(viewer: Viewer): Promise<HouseholdChoice[]>;
  /** The households where someone else with an account is Primary, which this person can't be made Primary of. */
  householdsWithPrimary(viewer: Viewer, exceptMemberId: string): Promise<string[]>;
  /** `changed` marks a refusal after which the role should be read again. */
  setChurchRole(viewer: Viewer, memberId: string, role: UserRole): Promise<WriteResult>;
  /** With `same`, the details are saved first, so a refused one leaves the household as it was. */
  saveChurchMember(viewer: Viewer, memberId: string, save: MemberSave, same?: SamePerson): Promise<MemberSaved>;
  /** Sends the web's invite email through the web route. */
  invitePerson(input: InvitePersonInput): Promise<InviteSent>;
  churchGroups(viewer: Viewer): Promise<ChurchGroupRow[]>;
  /** Null when the church has no such group. */
  churchGroup(viewer: Viewer, groupId: string): Promise<ChurchGroup | null>;
  groupLeaderRoster(viewer: Viewer, groupId: string): Promise<LeaderRoster>;
  /** `inGroup` promotes a member in place; anyone else joins the group as a leader. */
  addGroupLeader(viewer: Viewer, groupId: string, profileId: string, inGroup: boolean): Promise<WriteResult>;
  removeGroupLeader(viewer: Viewer, groupId: string, profileId: string): Promise<WriteResult>;
  /** What deleting someone's account removes and leaves, read from the web route that deletes it. */
  memberDeletionReview(memberId: string): Promise<MemberDeletionReview>;
  /** One delete request, never repeated by itself. */
  deleteMember(memberId: string): Promise<MemberDeleted>;
};
