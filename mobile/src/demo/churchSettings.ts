// Church settings, Usage, Import members and the members export for the demo backend, held in memory
// so the simulator flow can change each setting and read it back. Who has an account is the backend's;
// the usage counts, the invites sent and the exported file are the demo's own, with example addresses only.
import type { WriteResult } from "@/data/backend";
import type { ChurchSettingsBackend } from "@/data/churchSettingsBackend";
import type { GroupCreationPolicy } from "@/shared/groupCreation";
import type { InviteLinkPolicy } from "@/shared/invites";
import { MAX_BULK_INVITES, BULK_INVITE_TOO_MANY } from "@/shared/inviteLimits";
import type { PrayerRetention } from "@/shared/prayerRetention";
import { normalizeEmail } from "@/shared/sanitize";
import type { UsagePeriod, UsageTotal } from "@/shared/usage";

export type DemoChurchSettingsHooks = {
  /** Every address with an account in the church. */
  memberEmails: () => (string | null)[];
  /** The switch the demo's Messages reads, so the tab follows a change here. */
  messages: { on: boolean };
};

type Held = {
  directoryOrgWide: boolean;
  discoveryOn: boolean;
  policy: GroupCreationPolicy;
  inviteLinks: InviteLinkPolicy;
  stewardsCanManage: boolean;
  timeZone: string;
  prayerRetention: PrayerRetention;
};

/** Page counts over 90 days; shorter periods take a share, so each period reads differently. */
const USAGE_90: UsageTotal[] = [
  { kind: "view", pattern: "/g/[groupId]", total: 412 },
  { kind: "view", pattern: "/g/[groupId]/calendar", total: 236 },
  { kind: "view", pattern: "/g/[groupId]/prayer", total: 181 },
  { kind: "view", pattern: "/directory", total: 97 },
  { kind: "view", pattern: "/g/[groupId]/lectures", total: 44 },
  { kind: "view", pattern: "/admin/settings", total: 3 },
  { kind: "error", pattern: "/g/[groupId]/calendar", total: 6 },
  { kind: "error", pattern: "/directory", total: 2 },
];

const ok: WriteResult = { ok: true };

export function createDemoChurchSettings(hooks: DemoChurchSettingsHooks): ChurchSettingsBackend {
  const held: Held = {
    directoryOrgWide: false,
    discoveryOn: true,
    policy: "approval",
    inviteLinks: "join",
    stewardsCanManage: true,
    timeZone: "America/Chicago",
    prayerRetention: "off",
  };
  const invited = new Set<string>();
  const emails = (list: (string | null)[]) => list.map((e) => normalizeEmail(e)).filter((e): e is string => !!e);
  const members = () => new Set(emails(hooks.memberEmails()));

  const set = <K extends keyof Held>(key: K) => async (_viewer: unknown, value: Held[K]): Promise<WriteResult> => {
    held[key] = value;
    return ok;
  };

  return {
    async churchSettings() {
      return {
        directoryOrgWide: held.directoryOrgWide,
        groups: { discoveryOn: held.discoveryOn, policy: held.policy, inviteLinks: held.inviteLinks },
        stewardsCanManage: held.stewardsCanManage,
        timeZone: held.timeZone,
        prayerRetention: held.prayerRetention,
        messagesOn: hooks.messages.on,
        failed: {},
      };
    },
    saveDirectoryVisibility: set("directoryOrgWide"),
    saveGroupDiscovery: set("discoveryOn"),
    saveGroupCreationPolicy: set("policy"),
    saveInviteLinkPolicy: set("inviteLinks"),
    saveStewardsCanManage: set("stewardsCanManage"),
    saveTimeZone: set("timeZone"),
    savePrayerRetention: set("prayerRetention"),
    async saveMessagesEnabled(_viewer, on) {
      hooks.messages.on = on;
      return ok;
    },
    async churchUsage(_viewer, days: UsagePeriod) {
      return USAGE_90.map((row) => ({ ...row, total: Math.round((row.total * days) / 90) }));
    },
    async churchMemberEmails() {
      return members();
    },
    async inviteBulk(list) {
      if (list.length > MAX_BULK_INVITES) return { ok: false, message: BULK_INVITE_TOO_MANY };
      const joined = members();
      const unique = [...new Set(emails(list))];
      const toSend = unique.filter((e) => !joined.has(e) && !invited.has(e));
      for (const email of toSend) invited.add(email);
      return { ok: true, sent: toSend.length, skipped: unique.length - toSend.length, errors: [] };
    },
    async exportMembers() {
      const csv = ["First name,Last name,Email", "Avery,Sample,avery@example.com", "Jordan,Sample,jordan@example.com"].join("\r\n");
      return { ok: true, fileName: "members-hillside-church.csv", csv };
    },
  };
}
