import type { LinkBackend } from "@/data/links";
import { inviteJoinErrorMessage } from "@/shared/invites";

/** Links the simulator flow opens; every other token reads as a dead link. */
export const DEMO_LINKS = {
  openInvite: "d1000000-0000-4000-8000-000000000001",
  approvalInvite: "d1000000-0000-4000-8000-000000000002",
  deadInvite: "d1000000-0000-4000-8000-000000000003",
  householdInvite: "d1000000-0000-4000-8000-000000000011",
  deadHouseholdInvite: "d1000000-0000-4000-8000-000000000012",
  setup: "demo-setup-link",
  usedSetup: "demo-setup-used",
} as const;

const HOUSEHOLD_LINK_DEAD = "This link isn't valid anymore. Ask a church admin for a new one.";

const INVITED = { name: "Riley Sampleton", email: "riley.sampleton@example.test" };

export type DemoLinkWorld = {
  signedIn(): boolean;
  /** The signed-in member's household, or null. */
  householdOf(): string | null;
  /** Puts the signed-in member in the household. */
  joinHousehold(householdId: string): void;
  inGroup(groupId: string): boolean;
  /** Joins an open group or files a request to join one that asks for approval. */
  join(groupId: string, open: boolean): void;
  groupName(groupId: string): string | undefined;
  /** The group a team the member may read belongs to. */
  teamGroup(teamId: string): string | null;
};

export function createDemoLinks(
  world: DemoLinkWorld,
  groups: { open: string; approval: string },
  household: { id: string; name: string },
): LinkBackend {
  const inviteGroup = (token: string) =>
    token === DEMO_LINKS.openInvite ? groups.open : token === DEMO_LINKS.approvalInvite ? groups.approval : null;

  return {
    async groupInvite(token) {
      const groupId = inviteGroup(token);
      const groupName = groupId && world.groupName(groupId);
      if (!groupId || !groupName) return { kind: "invalid" };
      const viewer = !world.signedIn() ? "signed_out" : world.inGroup(groupId) ? "member" : "can_join";
      return { kind: "live", groupId, groupName, orgName: "Sample Organization", asksFirst: false, viewer };
    },
    async requestGroupInvite(token) {
      return inviteGroup(token) ? { ok: true, emailSent: true } : { ok: false, message: inviteJoinErrorMessage("GI001") };
    },
    async joinGroupInvite(token) {
      const groupId = inviteGroup(token);
      if (!groupId) return { ok: false, message: inviteJoinErrorMessage("GI001") };
      if (world.inGroup(groupId)) return { ok: true, outcome: "other" };
      const open = groupId === groups.open;
      world.join(groupId, open);
      return { ok: true, outcome: open ? "joined" : "requested" };
    },
    async householdInvite(token) {
      if (token !== DEMO_LINKS.householdInvite) return { kind: "invalid" };
      const shown = { memberName: INVITED.name, familyName: household.name };
      if (!world.signedIn()) return { kind: "live", ...shown, inviteEmail: INVITED.email, viewer: "signed_out" };
      const own = world.householdOf();
      return { kind: "live", ...shown, inviteEmail: null, viewer: own && own !== household.id ? "other_household" : "can_join" };
    },
    async requestHouseholdAccess(token) {
      return token === DEMO_LINKS.householdInvite ? { ok: true } : { ok: false, message: HOUSEHOLD_LINK_DEAD };
    },
    async joinHousehold(token) {
      if (token !== DEMO_LINKS.householdInvite) return { ok: false, message: HOUSEHOLD_LINK_DEAD };
      const own = world.householdOf();
      if (own && own !== household.id) {
        return { ok: false, message: "You're already in a household. Ask a church admin to move you." };
      }
      world.joinHousehold(household.id);
      return { ok: true };
    },
    async verifySetupLink(token) {
      if (token === DEMO_LINKS.usedSetup) return { kind: "set_up" };
      if (token !== DEMO_LINKS.setup) return { kind: "invalid" };
      return { kind: "live", ...INVITED, shareWith: "Sample Organization" };
    },
    async setUpAccount(token) {
      return token === DEMO_LINKS.setup ? { ok: true } : { ok: false, kind: "invalid" };
    },
    async teamGroup(teamId) {
      return world.teamGroup(teamId);
    },
  };
}
