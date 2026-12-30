// A leader's Group settings pages for the demo backend: Details, Privacy and joining and
// Permissions, held in memory so the simulator flow can save each one and read it back.
// Who is in the group, their names and the teams are the backend's.
import type { WriteResult } from "@/data/backend";
import { GROUP_PERMISSIONS, type GroupPermission } from "@/data/groupPermissions";
import type { GroupSettingsBackend } from "@/data/groupSettingsBackend";
import { permissionPeople } from "@/data/groupSettingsSupabase";
import type { DetailsFields } from "@/shared/detailsChanges";
import { GROUP_DEFAULT_COLOR } from "@/shared/groups";
import type { JoinPolicy } from "@/shared/joining";
import { displayName } from "@/shared/names";

import type { DemoDeletions } from "./deletion";
import { DEMO_ABOUT_HOSTING } from "./supperClub";

type Names = { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };

export type DemoGroupSettingsHooks = {
  me: () => string;
  /** The group's name and description as seeded. */
  group: (groupId: string) => { name: string; description: string | null } | undefined;
  roster: (groupId: string) => { profileId: string; leader: boolean }[];
  named: (profileId: string) => Names;
  hasLogin: (profileId: string) => boolean;
  teams: (groupId: string) => { id: string; name: string; memberIds: string[] }[];
  /** What a team gives its members, held with the teams. */
  teamPermissions: (teamId: string) => GroupPermission[];
  setTeamPermissions: (teamId: string, permissions: GroupPermission[]) => void;
  /** What a save changed, for the demo backend's other reads of the group. */
  changed: (groupId: string, change: { name?: string; description?: string | null; color?: string; isPrivate?: boolean; policy?: JoinPolicy }) => void;
  granted: (groupId: string, profileId: string, permissions: GroupPermission[]) => void;
  /** Grants the demo starts with, by group. */
  grants: Record<string, { profileId: string; permission: GroupPermission }[]>;
  deletions?: DemoDeletions;
};

type Held = {
  name: string;
  description: string | null;
  fields: DetailsFields;
  isPrivate: boolean;
  policy: JoinPolicy;
  prayerTeamId: string | null;
};

const DEFAULT_FIELDS: DetailsFields = {
  color: GROUP_DEFAULT_COLOR,
  calendar: { calendar_meeting_details: true, calendar_event_notes: true, calendar_event_location: true },
  reminders: { enabled: true, defaultDays: 1 },
  supperClub: false,
  aboutHosting: "",
  chat: true,
};

const copyFields = (f: DetailsFields): DetailsFields => ({ ...f, calendar: { ...f.calendar }, reminders: { ...f.reminders } });

export function createDemoGroupSettings(hooks: DemoGroupSettingsHooks): GroupSettingsBackend {
  return createDemoGroupSettingsStore(hooks).backend;
}

/** The pages' backend, and what the demo's Messages asks of the same settings. */
export type DemoGroupSettingsStore = {
  backend: GroupSettingsBackend;
  /** Whether the group's chat is on, as it is until a leader turns it off. */
  groupChatOn: (groupId: string) => boolean;
  /** The group's About hosting text, as the Supper club page and sign-up form show it. */
  aboutHosting: (groupId: string) => string | null;
};

export function createDemoGroupSettingsStore(hooks: DemoGroupSettingsHooks): DemoGroupSettingsStore {
  const held = new Map<string, Held>();
  const grants = new Map<string, Set<GroupPermission>>();
  for (const [groupId, list] of Object.entries(hooks.grants)) {
    for (const { profileId, permission } of list) {
      const key = `${groupId}:${profileId}`;
      grants.set(key, new Set([...(grants.get(key) ?? []), permission]));
    }
  }
  hooks.deletions?.onDelete((profileId) => {
    for (const key of [...grants.keys()]) if (key.endsWith(`:${profileId}`)) grants.delete(key);
  });

  function state(groupId: string): Held {
    const seeded = hooks.group(groupId);
    if (!seeded) throw new Error("no such group");
    let found = held.get(groupId);
    if (!found) {
      const fields = { ...copyFields(DEFAULT_FIELDS), aboutHosting: DEMO_ABOUT_HOSTING[groupId] ?? "" };
      found = { ...seeded, fields, isPrivate: false, policy: "approval", prayerTeamId: null };
      held.set(groupId, found);
    }
    return found;
  }

  const leads = (groupId: string) => hooks.roster(groupId).some((m) => m.profileId === hooks.me() && m.leader);
  const refused = (message: string): WriteResult => ({ ok: false, message });

  /** What is held once a save's own changes, from `before` to `after`, are applied to it. */
  const changed = (now: Iterable<GroupPermission>, before: readonly GroupPermission[], after: ReadonlySet<GroupPermission>) => {
    const held = new Set(now);
    for (const permission of GROUP_PERMISSIONS) {
      if (after.has(permission) && !before.includes(permission)) held.add(permission);
      if (!after.has(permission) && before.includes(permission)) held.delete(permission);
    }
    return held;
  };

  const backend: GroupSettingsBackend = {
    async groupDetails(_viewer, groupId) {
      const { name, description, fields } = state(groupId);
      return { name, description, fields: copyFields(fields) };
    },
    async saveGroupDetails(_viewer, groupId, save) {
      if (!leads(groupId)) return { ok: false, message: "Couldn't save the group. Try again.", landed: [] };
      const group = state(groupId);
      if (save.group) Object.assign(group, save.group);
      if (save.color) group.fields.color = save.color;
      hooks.changed(groupId, { ...save.group, ...(save.color ? { color: save.color } : {}) });
      const s = save.settings ?? {};
      const { calendar, reminders } = group.fields;
      if (s.calendar_meeting_details !== undefined) calendar.calendar_meeting_details = s.calendar_meeting_details;
      if (s.calendar_event_notes !== undefined) calendar.calendar_event_notes = s.calendar_event_notes;
      if (s.calendar_event_location !== undefined) calendar.calendar_event_location = s.calendar_event_location;
      if (s.event_reminders_enabled !== undefined) reminders.enabled = s.event_reminders_enabled;
      if (s.event_reminder_default_days !== undefined) reminders.defaultDays = s.event_reminder_default_days;
      if (s.supper_club_enabled !== undefined) group.fields.supperClub = s.supper_club_enabled;
      if (s.supper_about_hosting !== undefined) group.fields.aboutHosting = s.supper_about_hosting ?? "";
      if (s.chat_enabled !== undefined) group.fields.chat = s.chat_enabled;
      return { ok: true };
    },
    async prayerTeamSetting(_viewer, groupId) {
      const teams = hooks.teams(groupId).map((t) => {
        const memberNames = t.memberIds.map((id) => displayName(hooks.named(id))).sort();
        return { id: t.id, name: t.name, memberNames, hiddenCount: 0 };
      });
      const current = state(groupId).prayerTeamId;
      return { teams, currentId: teams.some((t) => t.id === current) ? current : null };
    },
    async setPrayerTeam(_viewer, groupId, teamId) {
      if (!leads(groupId)) return refused("Couldn't save the prayer team. Try again.");
      state(groupId).prayerTeamId = teamId;
      return { ok: true };
    },
    async groupPrivacy(_viewer, groupId) {
      const { isPrivate, policy } = state(groupId);
      return { isPrivate, policy, discoveryOn: true };
    },
    async setGroupPrivate(_viewer, groupId, isPrivate) {
      if (!leads(groupId)) return refused("Couldn't save the setting. Try again.");
      state(groupId).isPrivate = isPrivate;
      hooks.changed(groupId, { isPrivate });
      return { ok: true };
    },
    async setJoinPolicy(_viewer, groupId, policy) {
      if (!leads(groupId)) return refused("Couldn't save how people join. Try again.");
      state(groupId).policy = policy;
      hooks.changed(groupId, { policy });
      return { ok: true };
    },
    async groupPermissions(_viewer, groupId) {
      const members = hooks.roster(groupId).map((m) => ({
        profile_id: m.profileId,
        role: m.leader ? "leader" : "member",
        profiles: { ...hooks.named(m.profileId), has_login: hooks.hasLogin(m.profileId) },
      }));
      const rows = members.flatMap((m) =>
        [...(grants.get(`${groupId}:${m.profile_id}`) ?? [])].map((permission) => ({ profile_id: m.profile_id, permission })),
      );
      const teams = hooks.teams(groupId);
      return permissionPeople(members, rows, {
        names: teams.map(({ id, name }) => ({ id, name })),
        grants: teams.flatMap((t) => hooks.teamPermissions(t.id).map((permission) => ({ team_id: t.id, permission }))),
        seats: teams.flatMap((t) => t.memberIds.map((profile_id) => ({ team_id: t.id, profile_id }))),
      });
    },
    async savePermissions(_viewer, groupId, personId, before, after) {
      const member = hooks.roster(groupId).find((m) => m.profileId === personId);
      if (!leads(groupId) || !member || member.leader || !hooks.hasLogin(personId)) {
        return refused("Couldn't save the permissions. Reload the page and try again.");
      }
      const held = changed(grants.get(`${groupId}:${personId}`) ?? [], before, after);
      grants.set(`${groupId}:${personId}`, held);
      hooks.granted(groupId, personId, [...held]);
      return { ok: true };
    },
    async saveTeamPermissions(_viewer, groupId, teamId, before, after) {
      if (!leads(groupId) || !hooks.teams(groupId).some((t) => t.id === teamId)) {
        return refused("Couldn't save the permissions. Reload the page and try again.");
      }
      hooks.setTeamPermissions(teamId, [...changed(hooks.teamPermissions(teamId), before, after)]);
      return { ok: true };
    },
  };
  return {
    backend,
    groupChatOn: (groupId) => held.get(groupId)?.fields.chat ?? true,
    aboutHosting: (groupId) => held.get(groupId)?.fields.aboutHosting ?? DEMO_ABOUT_HOSTING[groupId] ?? null,
  };
}
