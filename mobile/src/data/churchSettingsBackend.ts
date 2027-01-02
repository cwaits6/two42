import type { GroupCreationPolicy } from "@/shared/groupCreation";
import type { InviteLinkPolicy } from "@/shared/invites";
import type { PrayerRetention } from "@/shared/prayerRetention";
import type { UsagePeriod, UsageTotal } from "@/shared/usage";

import type { WriteResult } from "./backend";
import type { Viewer } from "./types";

export type ChurchSettingsSection = "directory" | "groups" | "giving" | "timeZone" | "prayer" | "messages";

/** Church settings as the web's page reads them; each section is null when its own read failed. */
export type ChurchSettings = {
  directoryOrgWide: boolean | null;
  groups: { discoveryOn: boolean; policy: GroupCreationPolicy; inviteLinks: InviteLinkPolicy } | null;
  stewardsCanManage: boolean | null;
  timeZone: string | null;
  prayerRetention: PrayerRetention | null;
  messagesOn: boolean | null;
  /** The reference each failed section was logged under, for its failed state. */
  failed: Partial<Record<ChurchSettingsSection, string>>;
};

/** What the web's Import members route answered; `errors` names each address that couldn't be sent. */
export type BulkInviteResult = { ok: true; sent: number; skipped: number; errors: string[] } | { ok: false; message: string };

/** The members file as the web's export route builds it. Its contents are never logged. */
export type MembersExport = { ok: true; fileName: string; csv: string } | { ok: false; message: string };

export type ChurchSettingsBackend = {
  churchSettings(viewer: Viewer): Promise<ChurchSettings>;
  saveDirectoryVisibility(viewer: Viewer, orgWide: boolean): Promise<WriteResult>;
  saveGroupDiscovery(viewer: Viewer, on: boolean): Promise<WriteResult>;
  saveGroupCreationPolicy(viewer: Viewer, policy: GroupCreationPolicy): Promise<WriteResult>;
  saveInviteLinkPolicy(viewer: Viewer, policy: InviteLinkPolicy): Promise<WriteResult>;
  saveStewardsCanManage(viewer: Viewer, on: boolean): Promise<WriteResult>;
  saveTimeZone(viewer: Viewer, zone: string): Promise<WriteResult>;
  savePrayerRetention(viewer: Viewer, retention: PrayerRetention): Promise<WriteResult>;
  saveMessagesEnabled(viewer: Viewer, on: boolean): Promise<WriteResult>;
  /** The church's page counts over the last `days` days. */
  churchUsage(viewer: Viewer, days: UsagePeriod): Promise<UsageTotal[]>;
  /** Every address with an account in the church, lowercased, to mark who has already joined. */
  churchMemberEmails(): Promise<Set<string>>;
  /** Sends the web's invite emails through the web route, which skips anyone who joined or was invited. */
  inviteBulk(emails: string[]): Promise<BulkInviteResult>;
  exportMembers(): Promise<MembersExport>;
};
