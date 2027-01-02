// Inviting or linking a member without an account for the demo backend. Nothing is sent: a sent
// invite saves its address on the member, as the web's route does, and a link request moves nothing.
import type { MemberAccountsBackend, MemberGroup } from "@/data/memberAccounts";
import { EMAIL } from "@/shared/emailAddress";
import { failureMessage } from "@/shared/errorCopy";
import { KNOWN_FAILURES, type LinkAccountCandidate } from "@/shared/linkToAccount";
import { INVITE_HAS_ACCOUNT, INVITE_IN_USE } from "@/shared/memberAccountResponse";
import { INVALID_EMAIL } from "@/shared/memberInvite";

export type DemoMemberAccountsHooks = {
  isAdmin: () => boolean;
  /** Whether the viewer leads the group or holds Manage members in it. */
  manages: (groupId: string) => boolean;
  /** The ids of everyone in the group. */
  roster: (groupId: string) => string[];
  hasLogin: (profileId: string) => boolean;
  groupsOf: (profileId: string) => MemberGroup[];
  /** The church's approved accounts. */
  accounts: () => LinkAccountCandidate[];
  /** Every address in the church, lower case, with whose it is. */
  emails: () => { id: string; email: string }[];
  saveEmail: (profileId: string, email: string) => void;
};

export function createDemoMemberAccounts(hooks: DemoMemberAccountsHooks): MemberAccountsBackend {
  /** As member_without_account_convertible(): a church admin, or whoever manages every group the member is in. */
  const convertible = (groupId: string) =>
    hooks.isAdmin() || hooks.manages(groupId)
      ? hooks.roster(groupId).filter((id) => !hooks.hasLogin(id) && (hooks.isAdmin() || hooks.groupsOf(id).every((g) => hooks.manages(g.id))))
      : [];

  return {
    async convertibleMembers(groupId) {
      return convertible(groupId);
    },

    async inviteMember(groupId, profileId, email) {
      if (!convertible(groupId).includes(profileId)) return { sent: false, error: failureMessage("send the invite", 403) };
      const address = email.trim().toLowerCase();
      if (!EMAIL.test(address)) return { sent: false, error: INVALID_EMAIL, field: "email" };
      const holder = hooks.emails().find((held) => held.email === address && held.id !== profileId);
      if (holder) return { sent: false, error: hooks.hasLogin(holder.id) ? INVITE_HAS_ACCOUNT : INVITE_IN_USE, field: "email" };
      hooks.saveEmail(profileId, address);
      return { sent: true };
    },

    async requestLink(groupId, profileId, accountId) {
      if (!convertible(groupId).includes(profileId)) return { ok: false, message: failureMessage("send the request", 403) };
      if (!hooks.accounts().some((account) => account.id === accountId)) return { ok: false, message: KNOWN_FAILURES[400] };
      return { ok: true };
    },

    async memberGroups(_viewer, memberId) {
      return hooks.isAdmin() ? hooks.groupsOf(memberId).sort((a, b) => a.name.localeCompare(b.name)) : [];
    },

    async churchAccounts() {
      return hooks.isAdmin() ? hooks.accounts() : [];
    },
  };
}
