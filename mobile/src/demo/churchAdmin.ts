// Church admin's Requests and Members for the demo backend, held in memory so the simulator flow can
// approve, decline, change a role, invite and edit, and read each back. The people, their profiles,
// households, groups and join requests are the backend's; the access requests, the person waiting
// for approval, the invite and the member without an account are the demo's own.
import type { WriteResult } from "@/data/backend";
import type {
  AccessRequest,
  ChurchAdminBackend,
  ChurchMember,
  HouseholdChoice,
  MemberSave,
} from "@/data/churchAdminBackend";
import { invitedNotSignedUp } from "@/data/churchAdminRows";
import type { JoinRequest, ReviewResult } from "@/data/peopleBackend";
import type { FamilyMemberRelationship, OwnProfile, UserRole, Viewer } from "@/data/types";
import { deletionCopy, type DeletionSummary, LAST_CHURCH_ADMIN_MESSAGE } from "@/shared/deletionCopy";
import { failureMessage } from "@/shared/errorCopy";
import type { WaitingFamilyRequest } from "@/shared/familyLinks";
import { groupCreationErrorMessage } from "@/shared/groupCreation";
import { validateInvitePerson } from "@/shared/inviteForm";
import { displayName, type NameParts } from "@/shared/names";
import { normalizeEmail } from "@/shared/sanitize";

const DAY_MS = 24 * 60 * 60 * 1000;
const ALREADY_REVIEWED = "This request was already reviewed.";
const LAST_CHURCH_ADMIN = "Couldn't change this role. A church needs at least one church admin.";
const EMAIL_IN_USE = "Someone in this church already uses that email.";

export const DEMO_PENDING_PERSON = "9f000000-0000-0000-0000-000000000001";
export const DEMO_NO_ACCOUNT_PERSON = "9f000000-0000-0000-0000-000000000002";

export type DemoChurchAdminHooks = {
  /** The church's accounts, with names as each profile has them now. */
  people: () => { id: string; email: string | null; name: NameParts; hasLogin: boolean }[];
  saveEmail: (id: string, email: string | null) => void;
  /** Any account's profile as its reads return it, the demo's own people included. */
  profileOf: (id: string) => OwnProfile;
  households: () => HouseholdChoice[];
  householdAddress: (id: string) => { address_line1: string | null; city: string | null } | null;
  /** Writes any account's profile changes, for the backend's other reads of it. */
  saveProfile: (id: string, save: MemberSave) => void;
  /** Puts a member in the household that lists someone as the person it lists; false when no household lists them. */
  placeAsListing: (id: string, listingId: string, householdId: string, relationship: FamilyMemberRelationship) => boolean;
  groups: () => { id: string; name: string }[];
  joinRequests: (groupId: string) => Promise<JoinRequest[]>;
  /** Requests for a new group that members sent, oldest first. */
  groupRequests: () => { id: string; name: string; by: string }[];
  groupRequestDecided: (id: string, approved: boolean) => void;
  /** Family requests that wait for a member without an account. */
  familyRequests: () => WaitingFamilyRequest[];
  named: (id: string) => NameParts;
  /** What deleting this account would leave: its funds, the groups it leads alone, and its household's fate. */
  deletionOutcome: (id: string) => {
    fundsPassedOn: number;
    fundsNeedingRecipient: number;
    groupsLosingLeader: number;
    household: DeletionSummary["household"];
  };
  /** Shared with sign-in, so a deleted account cannot sign in again. */
  deletedAccounts: Set<string>;
  /** Deletes the account and what it holds, as the review's copy says. */
  deleteAccount: (id: string) => void;
};

/** `profile` is as the person was added; their edits are the backend's, as everyone else's are. */
type Held = { profile: OwnProfile; email: string | null; hasLogin: boolean };

const blankProfile = (id: string, first: string, last: string): OwnProfile => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  family_id: null,
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  title: null,
  suffix: null,
  gender: null,
  avatar_url: null,
  phonetic_first_name: null,
  phonetic_last_name: null,
  work_email: null,
  website_url: null,
  website_kind: null,
  social_profiles: null,
});

const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

type GroupsPart = "churchGroups" | "churchGroup" | "groupLeaderRoster" | "addGroupLeader" | "removeGroupLeader";

export type DemoChurchAdmin = {
  backend: Omit<ChurchAdminBackend, GroupsPart>;
  /** A church role as this store holds it, for the backend's other reads of who is approved. */
  roleOf: (id: string) => UserRole;
  /** The demo's own people who can sign in, pending ones included. */
  ownAccounts: () => string[];
  /** The demo's own people, with and without an account. */
  ownMembers: () => string[];
  /** One of the demo's own people with their email, or undefined for anyone else. */
  ownAccount: (id: string) => { profile: OwnProfile; email: string | null } | undefined;
};

export function createDemoChurchAdmin(hooks: DemoChurchAdminHooks, adminId: string): DemoChurchAdmin {
  const access: (AccessRequest & { status: "pending" | "approved" | "denied" })[] = [
    { id: "9a000000-0000-0000-0000-000000000001", name: "Nora Testwell", email: "nora.testwell@example.test", message: "We visited last Sunday and would love to join.", created_at: ago(1), status: "pending" },
    { id: "9a000000-0000-0000-0000-000000000002", name: "Owen Fauxley", email: "owen.fauxley@example.test", message: null, created_at: ago(3), status: "pending" },
    { id: "9a000000-0000-0000-0000-000000000003", name: "Quinn Invitedson", email: "quinn.invitedson@example.test", message: null, created_at: ago(6), status: "approved" },
  ];
  // The demo's own people: someone who signed up and waits for approval, and someone a leader added.
  const own = new Map<string, Held>([
    [DEMO_PENDING_PERSON, { profile: blankProfile(DEMO_PENDING_PERSON, "Piper", "Pendingly"), email: "piper.pendingly@example.test", hasLogin: true }],
    [DEMO_NO_ACCOUNT_PERSON, { profile: blankProfile(DEMO_NO_ACCOUNT_PERSON, "Rowan", "Nologin"), email: null, hasLogin: false }],
  ]);
  const roles = new Map<string, UserRole>([
    [adminId, "admin"],
    [DEMO_PENDING_PERSON, "pending"],
    [DEMO_NO_ACCOUNT_PERSON, "member"],
  ]);
  const emails = new Map<string, string | null>();
  // Accounts a church admin deleted, which every read here then leaves out.
  const deleted = hooks.deletedAccounts;
  let serial = access.length;

  const isAdmin = (viewer: Viewer) => viewer.role === "admin";
  const roleOf = (id: string): UserRole => roles.get(id) ?? "member";
  const seeded = () => hooks.people().filter((p) => !own.has(p.id) && !deleted.has(p.id));
  const emailOf = (id: string): string | null =>
    emails.has(id) ? emails.get(id)! : (own.get(id)?.email ?? seeded().find((p) => p.id === id)?.email ?? null);
  const exists = (id: string) => !deleted.has(id) && (own.has(id) || seeded().some((p) => p.id === id));
  const members = (): ChurchMember[] => [
    ...seeded().map((p) => ({ id: p.id, ...p.name, preferred_name: p.name.preferred_name ?? null, suffix: p.name.suffix ?? null, email: emailOf(p.id), role: roleOf(p.id), has_login: p.hasLogin })),
    ...[...own.values()].filter(({ profile }) => !deleted.has(profile.id)).map(({ profile: { id }, hasLogin }) => {
      const { first_name, last_name, preferred_name, suffix } = hooks.profileOf(id);
      return { id, first_name, last_name, preferred_name, suffix, email: emailOf(id), role: roleOf(id), has_login: hasLogin };
    }),
  ];
  const pending = () => access.filter((r) => r.status === "pending");
  const refused = (message: string, gone = false): ReviewResult => ({ ok: false, message, gone });
  /** `viewer` is null for an approval, whose route makes its own church admin check. */
  const decide = (viewer: Viewer | null, id: string, status: "approved" | "denied"): ReviewResult => {
    if (viewer && !isAdmin(viewer)) return refused(failureMessage("decline the request", 403));
    const found = access.find((r) => r.id === id && r.status === "pending");
    if (!found) return refused(ALREADY_REVIEWED, true);
    found.status = status;
    return { ok: true };
  };

  const backend: Omit<ChurchAdminBackend, GroupsPart> = {
    async churchRequestsWaiting(viewer) {
      if (!isAdmin(viewer)) return 0;
      const join = await Promise.all(hooks.groups().map((g) => hooks.joinRequests(g.id)));
      return pending().length + hooks.groupRequests().length + join.flat().length + hooks.familyRequests().length;
    },

    async churchRequests(viewer) {
      if (!isAdmin(viewer)) return { access: [], group: [], join: [], family: [], waiting: 0, failed: {} };
      const groups = hooks.groups();
      const join = await Promise.all(groups.map(async (group) => (await hooks.joinRequests(group.id)).map((r) => ({ ...r, group }))));
      const group = hooks.groupRequests().map((r, i) => ({ id: r.id, name: r.name, description: null, created_at: ago(i + 1), requester: hooks.named(r.by) }));
      const rows = pending().map(({ status: _, ...r }) => r);
      const family = hooks.familyRequests();
      return { access: rows, group, join: join.flat(), family, waiting: rows.length + group.length + join.flat().length + family.length, failed: {} };
    },

    async approveAccessRequest(request) {
      return decide(null, request.id, "approved");
    },

    async declineAccessRequest(viewer, requestId) {
      return decide(viewer, requestId, "denied");
    },

    async approveGroupRequest(requestId) {
      if (!hooks.groupRequests().some((r) => r.id === requestId)) return refused(groupCreationErrorMessage("GC004"), true);
      hooks.groupRequestDecided(requestId, true);
      return { ok: true };
    },

    async declineGroupRequest(viewer, requestId) {
      if (!isAdmin(viewer)) return refused(failureMessage("decline the request", 403));
      if (!hooks.groupRequests().some((r) => r.id === requestId)) return refused(ALREADY_REVIEWED, true);
      hooks.groupRequestDecided(requestId, false);
      return { ok: true };
    },

    async churchPeople(viewer) {
      if (!isAdmin(viewer)) return { members: [], invited: [] };
      const people = members();
      const invited = access.filter((r) => r.status === "approved").map(({ id, name, email }) => ({ id, name, email }));
      return { members: people, invited: invitedNotSignedUp(invited, people) };
    },

    async churchMember(viewer, memberId) {
      if (!isAdmin(viewer) || !exists(memberId)) return null;
      const held = own.get(memberId);
      const profile = hooks.profileOf(memberId);
      return {
        profile: { ...profile },
        role: roleOf(memberId),
        email: emailOf(memberId),
        hasLogin: held ? held.hasLogin : seeded().some((p) => p.id === memberId && p.hasLogin),
        adminCount: members().filter((m) => m.role === "admin").length,
        household: profile.family_id ? hooks.householdAddress(profile.family_id) : null,
      };
    },

    async churchHouseholds(viewer) {
      return isAdmin(viewer) ? hooks.households() : [];
    },

    async householdsWithPrimary(viewer, exceptMemberId) {
      if (!isAdmin(viewer)) return [];
      return members()
        .filter((m) => m.has_login && m.id !== exceptMemberId)
        .flatMap((m) => {
          const { family_id, relationship } = hooks.profileOf(m.id);
          return family_id && relationship === "primary" ? [family_id] : [];
        });
    },

    async setChurchRole(viewer, memberId, role): Promise<WriteResult> {
      if (!isAdmin(viewer) || !exists(memberId)) return { ok: false, message: failureMessage("change this role") };
      const admins = members().filter((m) => m.role === "admin").length;
      if (roleOf(memberId) === "admin" && role !== "admin" && admins <= 1) {
        return { ok: false, message: LAST_CHURCH_ADMIN, changed: true };
      }
      roles.set(memberId, role);
      return { ok: true };
    },

    async saveChurchMember(viewer, memberId, save, same) {
      if (!isAdmin(viewer) || !exists(memberId)) return { ok: false, message: failureMessage("save the profile") };
      if (save.email !== undefined) {
        const next = normalizeEmail(save.email);
        if (next && members().some((m) => m.id !== memberId && normalizeEmail(m.email) === next)) {
          return { ok: false, message: EMAIL_IN_USE, field: "email" };
        }
        emails.set(memberId, next);
        hooks.saveEmail(memberId, next);
      }
      const { email: _, ...profile } = save;
      hooks.saveProfile(memberId, profile);
      if (same && !hooks.placeAsListing(memberId, same.listingId, same.householdId, same.relationship)) return { ok: false, message: failureMessage("save the profile") };
      return { ok: true };
    },

    async memberDeletionReview(memberId) {
      if (!exists(memberId)) return { kind: "gone", message: "That account is already deleted." };
      const admins = members().filter((m) => m.role === "admin").length;
      if (roleOf(memberId) === "admin" && admins <= 1) return { kind: "refused", message: LAST_CHURCH_ADMIN_MESSAGE.other };
      const name = displayName(members().find((m) => m.id === memberId));
      const { household, ...counts } = hooks.deletionOutcome(memberId);
      return {
        kind: "review",
        copy: deletionCopy(
          {
            name,
            lastChurchAdmin: false,
            platformOperator: false,
            groupContent: { kind: "counts", ...counts },
            household,
          },
          "other",
        ),
      };
    },

    async deleteMember(memberId) {
      if (memberId === adminId) return { kind: "failed", message: failureMessage("delete this account", 403) };
      if (!exists(memberId)) return { kind: "gone", message: "That account is already deleted." };
      hooks.deleteAccount(memberId);
      return { kind: "deleted", notice: null };
    },

    async invitePerson(input) {
      const { input: clean, errors } = validateInvitePerson(input);
      if (Object.keys(errors).length) return { ok: false, message: null, fieldErrors: errors };
      if (members().some((m) => normalizeEmail(m.email) === clean.email)) {
        return { ok: false, message: null, fieldErrors: { email: "This email already has an account. No invite was sent." } };
      }
      if (access.some((r) => r.status !== "denied" && normalizeEmail(r.email) === clean.email)) {
        return {
          ok: false,
          message: null,
          fieldErrors: { email: "This email already has an invite or a request to join. No invite was sent." },
        };
      }
      serial += 1;
      access.push({
        id: `9a000000-0000-0000-0000-${String(serial).padStart(12, "0")}`,
        name: `${clean.firstName} ${clean.lastName}`,
        email: clean.email,
        message: null,
        created_at: new Date().toISOString(),
        status: "approved",
      });
      return { ok: true };
    },
  };

  return {
    backend,
    roleOf,
    ownAccounts: () => [...own.values()].filter(({ profile, hasLogin }) => hasLogin && !deleted.has(profile.id)).map(({ profile }) => profile.id),
    ownMembers: () => [...own.keys()].filter((id) => !deleted.has(id)),
    ownAccount: (id) => {
      const held = deleted.has(id) ? undefined : own.get(id);
      return held && { profile: held.profile, email: emailOf(id) };
    },
  };
}
