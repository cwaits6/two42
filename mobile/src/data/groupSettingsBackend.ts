import type { DetailsFields, SettingsChanges } from "@/shared/detailsChanges";
import type { JoinPolicy } from "@/shared/joining";
import type { PermissionTeam } from "@/shared/permissionSources";
import type { PartRead } from "@/shared/unreadParts";

import type { WriteResult } from "./backend";
import type { GroupPermission } from "./groupPermissions";
import type { Viewer } from "./types";

/** The group_settings columns the app reads, as the web's GroupSettings type has them. */
export type GroupSettings = {
  serving_link_mode: "login" | "signed" | null;
  calendar_meeting_details: boolean;
  calendar_event_notes: boolean;
  calendar_event_location: boolean;
  event_reminders_enabled: boolean;
  event_reminder_default_days: number;
  supper_club_enabled: boolean;
  supper_about_hosting: string | null;
  chat_enabled: boolean;
};

/** What Details shows: the group's name and description, and the fields its one Save writes, the Group chat switch among them. */
export type GroupDetails = { name: string; description: string | null; fields: DetailsFields };

/** What one Details Save writes; each part is present only when it changed. */
export type DetailsSave = {
  group?: { name: string; description: string | null };
  color?: string;
  settings?: SettingsChanges;
};

/**
 * The parts are written in turn and the first that fails stops the rest; `landed` names the parts
 * written before it, so the page moves only their baseline.
 */
export type DetailsSaved = { ok: true } | { ok: false; message: string; landed: ("group" | "color")[] };

/** `hiddenCount`: people on the team whose names the leader can't see. */
export type PrayerTeamOption = { id: string; name: string; memberNames: string[]; hiddenCount: number };

/** The group's teams to choose from, and its prayer team; `currentId` is null when it is off. */
export type PrayerTeamSetting = { teams: PrayerTeamOption[]; currentId: string | null };

export type GroupPrivacy = { isPrivate: boolean; policy: JoinPolicy; discoveryOn: boolean } & PartRead;

/**
 * A member who isn't a leader and can sign in, with the permissions a leader gave them and the
 * teams they are on that give their members permissions.
 */
export type PermissionPerson = { id: string; name: string; permissions: GroupPermission[]; teams: PermissionTeam[] };

export type GroupSettingsBackend = {
  /** Details' name, description, color and settings; never defaults in place of a failed read. */
  groupDetails(viewer: Viewer, groupId: string): Promise<GroupDetails>;
  saveGroupDetails(viewer: Viewer, groupId: string, save: DetailsSave): Promise<DetailsSaved>;
  prayerTeamSetting(viewer: Viewer, groupId: string): Promise<PrayerTeamSetting>;
  /** Turns the prayer team on with this team, or off with null. */
  setPrayerTeam(viewer: Viewer, groupId: string, teamId: string | null): Promise<WriteResult>;
  groupPrivacy(viewer: Viewer, groupId: string): Promise<GroupPrivacy>;
  setGroupPrivate(viewer: Viewer, groupId: string, isPrivate: boolean): Promise<WriteResult>;
  setJoinPolicy(viewer: Viewer, groupId: string, policy: JoinPolicy): Promise<WriteResult>;
  /** The group's members a leader may give permissions to, by name. */
  groupPermissions(viewer: Viewer, groupId: string): Promise<PermissionPerson[]>;
  /** Writes only the difference between `before` and `after`. */
  savePermissions(
    viewer: Viewer,
    groupId: string,
    personId: string,
    before: readonly GroupPermission[],
    after: ReadonlySet<GroupPermission>,
  ): Promise<WriteResult>;
  /** The same for what a team gives its members. The database lets only a leader of the group change it. */
  saveTeamPermissions(
    viewer: Viewer,
    groupId: string,
    teamId: string,
    before: readonly GroupPermission[],
    after: ReadonlySet<GroupPermission>,
  ): Promise<WriteResult>;
};
