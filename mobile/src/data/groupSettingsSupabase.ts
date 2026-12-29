// A leader's Group settings pages, each read and write the one the web's page makes, as the
// signed-in member, so row-level security decides. A write the policies refuse matches zero rows
// without an error, so every write selects what it touched and treats none as a refusal. The
// refusal messages are the web's words.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { GROUP_DEFAULT_COLOR } from "@/shared/groups";
import { parseJoinPolicy, type JoinPolicy } from "@/shared/joining";
import { validateGroupColor } from "@/shared/groupSettings";
import { fetchAll } from "@/shared/fetchAll";
import { displayName } from "@/shared/names";

import { ReadError, unreadParts, type WriteResult } from "./backend";
import { GROUP_PERMISSIONS, isGroupPermission, type GroupPermission } from "./groupPermissions";
import type {
  DetailsSave,
  DetailsSaved,
  GroupDetails,
  GroupPrivacy,
  GroupSettingsBackend,
  PermissionPerson,
  PrayerTeamOption,
  PrayerTeamSetting,
} from "./groupSettingsBackend";
import { fetchHiddenPeople, fillPerson, hiddenById } from "./hiddenPeople";
import { readDiscoveryOn } from "./homeReads";
import type { Viewer } from "./types";

const DETAILS = "/g/[groupId]/settings/details";
const PRIVACY = "/g/[groupId]/settings/privacy";
const PERMISSIONS = "/g/[groupId]/settings/permissions";
const TEAMS = "/g/[groupId]/settings/teams";

const SETTINGS_COLUMNS =
  "calendar_meeting_details, calendar_event_notes, calendar_event_location, event_reminders_enabled, event_reminder_default_days, supper_club_enabled, supper_about_hosting, chat_enabled";

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

const refused = (message: string): { ok: false; message: string } => ({ ok: false, message });

type NameColumns = { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };

export async function readGroupDetails(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<GroupDetails> {
  const [group, calendar, settings] = await Promise.all([
    client.from("groups").select("name, description").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle(),
    client
      .from("event_calendars")
      .select("id, name, color")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("created_at")
      .order("id")
      .limit(1)
      .maybeSingle(),
    client.from("group_settings").select(SETTINGS_COLUMNS).eq("org_id", viewer.orgId).eq("group_id", groupId).maybeSingle(),
  ]);
  if (group.error || !group.data) fail("Group details read failed", group.error ?? "no row", DETAILS, "groups");
  if (calendar.error) fail("Group calendar read failed", calendar.error, DETAILS, "event_calendars");
  if (settings.error) fail("Group settings read failed", settings.error, DETAILS, "group_settings");
  const row = (settings.data ?? {}) as Partial<Record<string, boolean | number | string | null>>;
  const { name, description } = group.data as { name: string; description: string | null };
  const color = (calendar.data as { color: string | null } | null)?.color;
  return {
    name,
    description,
    fields: {
      color: color ?? GROUP_DEFAULT_COLOR,
      calendar: {
        calendar_meeting_details: (row.calendar_meeting_details as boolean | null | undefined) ?? true,
        calendar_event_notes: (row.calendar_event_notes as boolean | null | undefined) ?? true,
        calendar_event_location: (row.calendar_event_location as boolean | null | undefined) ?? true,
      },
      reminders: {
        enabled: (row.event_reminders_enabled as boolean | null | undefined) ?? true,
        defaultDays: (row.event_reminder_default_days as number | null | undefined) ?? 1,
      },
      supperClub: (row.supper_club_enabled as boolean | null | undefined) ?? false,
      aboutHosting: (row.supper_about_hosting as string | null | undefined) ?? "",
      chat: (row.chat_enabled as boolean | null | undefined) ?? true,
    },
  };
}

/** One upsert of the group's settings row, stamped as the web stamps it. */
async function upsertSettings(client: SupabaseClient, viewer: Viewer, groupId: string, columns: Record<string, unknown>, step: string) {
  const { data, error } = await client
    .from("group_settings")
    .upsert({ group_id: groupId, ...columns, updated_by: viewer.userId, updated_at: new Date().toISOString() })
    .select("group_id");
  if (error || !data?.length) {
    logError("Group settings save failed", error ?? { code: "no_rows" }, { route: DETAILS, step });
    return false;
  }
  return true;
}

/** The group's calendar id, adding the calendar only when the read confirmed the group has none. */
async function ensureGroupCalendar(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<string | null> {
  const existing = await client
    .from("event_calendars")
    .select("id")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .order("created_at")
    .order("id")
    .limit(1)
    .maybeSingle();
  if (existing.error) return null;
  if (existing.data) return (existing.data as { id: string }).id;
  const group = await client.from("groups").select("name").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle();
  if (group.error || !group.data) return null;
  const added = await client
    .from("event_calendars")
    .insert({ org_id: viewer.orgId, group_id: groupId, name: (group.data as { name: string }).name, color: GROUP_DEFAULT_COLOR })
    .select("id")
    .single();
  return added.error || !added.data ? null : (added.data as { id: string }).id;
}

/**
 * The color step of the web's About save route, made here as the member because the web strips a
 * bearer token from that route: the same calendar, the same column, the same color check.
 */
async function saveColor(client: SupabaseClient, viewer: Viewer, groupId: string, color: string): Promise<boolean> {
  if (!validateGroupColor(color).ok) return false;
  const calendarId = await ensureGroupCalendar(client, viewer, groupId);
  if (!calendarId) {
    logError("Group color save failed", { code: "no_calendar" }, { route: DETAILS, step: "event_calendars" });
    return false;
  }
  const { data, error } = await client
    .from("event_calendars")
    .update({ color })
    .eq("id", calendarId)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .select("id");
  if (error || !data?.length) {
    logError("Group color save failed", error ?? { code: "no_rows" }, { route: DETAILS, step: "event_calendars" });
    return false;
  }
  return true;
}

/** Writes each changed part in the web's order: the group's name and description, the color, then the settings. */
export async function saveGroupDetails(client: SupabaseClient, viewer: Viewer, groupId: string, save: DetailsSave): Promise<DetailsSaved> {
  const landed: ("group" | "color")[] = [];
  if (save.group) {
    const { data, error } = await client
      .from("groups")
      .update({ name: save.group.name, description: save.group.description })
      .eq("org_id", viewer.orgId)
      .eq("id", groupId)
      .select("id");
    if (error || !data?.length) {
      logError("Group details save failed", error ?? { code: "no_rows" }, { route: DETAILS, step: "groups" });
      return { ok: false, message: "Couldn't save the group. Try again.", landed };
    }
    landed.push("group");
  }

  if (save.color) {
    if (!(await saveColor(client, viewer, groupId, save.color))) return { ok: false, message: failureMessage("save the group"), landed };
    landed.push("color");
  }

  if (save.settings && !(await upsertSettings(client, viewer, groupId, save.settings, "group_settings"))) {
    return { ok: false, message: failureMessage("save the group"), landed };
  }
  return { ok: true };
}

type TeamRow = { id: string; name: string; team_members: { profile_id: string; profiles: NameColumns | null }[] };

export async function readPrayerTeamSetting(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<PrayerTeamSetting> {
  const [settings, teams, hiddenPeople] = await Promise.all([
    client.from("group_settings").select("prayer_team_id").eq("org_id", viewer.orgId).eq("group_id", groupId).maybeSingle(),
    client
      .from("teams")
      .select("id, name, team_members(profile_id, profiles(first_name, last_name, preferred_name, suffix))")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("display_order"),
    fetchHiddenPeople(client),
  ]);
  if (settings.error) fail("Prayer team read failed", settings.error, DETAILS, "group_settings");
  if (teams.error) fail("Group teams read failed", teams.error, DETAILS, "teams");
  if (hiddenPeople.error) fail("Group teams read failed", hiddenPeople.error, DETAILS, "hidden_group_people");
  const hidden = hiddenById(hiddenPeople.data);
  const options: PrayerTeamOption[] = ((teams.data ?? []) as unknown as TeamRow[]).map((t) => {
    // A member the leader can't read or see by name is counted instead.
    const memberNames = t.team_members
      .flatMap((m) => {
        const person = fillPerson(m.profiles, m.profile_id, hidden);
        return person ? [displayName(person)] : [];
      })
      .sort();
    return { id: t.id, name: t.name, memberNames, hiddenCount: t.team_members.length - memberNames.length };
  });
  const teamId = (settings.data as { prayer_team_id: string | null } | null)?.prayer_team_id ?? null;
  // A prayer team that isn't one of the group's teams reads as off, as the web's card shows it.
  return { teams: options, currentId: options.some((t) => t.id === teamId) ? teamId : null };
}

export async function setPrayerTeam(client: SupabaseClient, viewer: Viewer, groupId: string, teamId: string | null): Promise<WriteResult> {
  const saved = await upsertSettings(client, viewer, groupId, { prayer_team_id: teamId }, "prayer_team_id");
  return saved ? { ok: true } : refused("Couldn't save the prayer team. Try again.");
}

export async function readGroupPrivacy(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<GroupPrivacy> {
  const [flags, discoveryOn] = await Promise.all([
    client.from("groups").select("is_private, join_policy").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle(),
    // It only words the page.
    readDiscoveryOn(client, viewer).catch(() => null),
  ]);
  // Never guessed values: a leader who sees "not private" for a private group may save on top of it.
  if (flags.error || !flags.data) fail("Group privacy read failed", flags.error ?? "no row", PRIVACY, "groups");
  const row = flags.data as { is_private: boolean; join_policy: string };
  return { isPrivate: row.is_private, policy: parseJoinPolicy(row.join_policy), discoveryOn: discoveryOn === true, ...unreadParts([discoveryOn === null, "discoveryOn"]) };
}

async function updateGroup(client: SupabaseClient, viewer: Viewer, groupId: string, values: Record<string, unknown>, step: string) {
  const { data, error } = await client.from("groups").update(values).eq("org_id", viewer.orgId).eq("id", groupId).select("id");
  if (error || !data?.length) {
    logError("Group privacy save failed", error ?? { code: "no_rows" }, { route: PRIVACY, step });
    return false;
  }
  return true;
}

export async function setGroupPrivate(client: SupabaseClient, viewer: Viewer, groupId: string, isPrivate: boolean): Promise<WriteResult> {
  return (await updateGroup(client, viewer, groupId, { is_private: isPrivate }, "is_private"))
    ? { ok: true }
    : refused("Couldn't save the setting. Try again.");
}

export async function setJoinPolicy(client: SupabaseClient, viewer: Viewer, groupId: string, policy: JoinPolicy): Promise<WriteResult> {
  return (await updateGroup(client, viewer, groupId, { join_policy: policy }, "join_policy"))
    ? { ok: true }
    : refused("Couldn't save how people join. Try again.");
}

export type PermissionMemberRow = {
  profile_id: string;
  role: string;
  profiles: (NameColumns & { has_login: boolean }) | null;
};

/**
 * Leaders hold every permission already, and a permission is no use to a member who cannot sign
 * in, so neither is listed: the list never offers a grant the web wouldn't.
 */
export function permissionPeople(
  members: PermissionMemberRow[],
  grants: { profile_id: string; permission: string }[],
  teams: PermissionTeamRows = { names: [], grants: [], seats: [] },
): PermissionPerson[] {
  const ticks = new Map<string, GroupPermission[]>();
  for (const { profile_id, permission } of grants) {
    if (isGroupPermission(permission)) ticks.set(profile_id, [...(ticks.get(profile_id) ?? []), permission]);
  }
  const given = new Map<string, GroupPermission[]>();
  for (const { team_id, permission } of teams.grants) {
    if (isGroupPermission(permission)) given.set(team_id, [...(given.get(team_id) ?? []), permission]);
  }
  // A team whose name the viewer can't read gives nothing that could be named.
  const named = teams.names.filter((t) => given.has(t.id));
  const seated = new Map<string, Set<string>>();
  for (const { team_id, profile_id } of teams.seats) {
    seated.set(profile_id, (seated.get(profile_id) ?? new Set()).add(team_id));
  }
  const teamsOf = (profileId: string) =>
    named
      .filter((t) => seated.get(profileId)?.has(t.id))
      .map((t) => ({ name: t.name, permissions: given.get(t.id) ?? [] }))
      .sort((a, b) => a.name.localeCompare(b.name));
  return members
    .filter((m) => m.role !== "leader" && m.profiles?.has_login !== false)
    .map((m) => ({
      id: m.profile_id,
      name: displayName(m.profiles),
      permissions: ticks.get(m.profile_id) ?? [],
      teams: teamsOf(m.profile_id),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The group's teams that give permissions: their names, what each gives and who is on them. */
export type PermissionTeamRows = {
  names: { id: string; name: string }[];
  grants: { team_id: string; permission: string }[];
  seats: { team_id: string; profile_id: string }[];
};

async function readPermissionTeams(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<PermissionTeamRows> {
  const grants = await fetchAll((from, to) =>
    client
      .from("team_permissions")
      .select("team_id, permission")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("team_id")
      .order("permission")
      .range(from, to),
  );
  if (grants.error) fail("Team permissions read failed", grants.error, PERMISSIONS, "team_permissions");
  const rows = (grants.data ?? []) as { team_id: string; permission: string }[];
  const teamIds = [...new Set(rows.map((r) => r.team_id))];
  if (teamIds.length === 0) return { names: [], grants: [], seats: [] };
  const [names, seats] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("teams")
        .select("id, name")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .in("id", teamIds)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("team_members")
        .select("team_id, profile_id")
        .eq("org_id", viewer.orgId)
        .in("team_id", teamIds)
        .order("team_id")
        .order("profile_id")
        .range(from, to),
    ),
  ]);
  if (names.error) fail("Permission teams read failed", names.error, PERMISSIONS, "teams");
  if (seats.error) fail("Permission team members read failed", seats.error, PERMISSIONS, "team_members");
  return {
    names: (names.data ?? []) as { id: string; name: string }[],
    grants: rows,
    seats: (seats.data ?? []) as { team_id: string; profile_id: string }[],
  };
}

export async function readGroupPermissions(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<PermissionPerson[]> {
  // The rows only show the ticks; who may do what is decided by has_group_permission().
  const [members, grants, teams, hiddenPeople] = await Promise.all([
    client
      .from("group_members")
      .select("profile_id, role, profiles(first_name, last_name, preferred_name, suffix, has_login)")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId),
    client.from("group_member_permissions").select("profile_id, permission").eq("org_id", viewer.orgId).eq("group_id", groupId),
    // A source that can't be read would show a team's permission as no permission at all.
    readPermissionTeams(client, viewer, groupId),
    fetchHiddenPeople(client),
  ]);
  if (members.error) fail("Permissions members read failed", members.error, PERMISSIONS, "group_members");
  if (grants.error) fail("Permissions read failed", grants.error, PERMISSIONS, "group_member_permissions");
  if (hiddenPeople.error) fail("Permissions members read failed", hiddenPeople.error, PERMISSIONS, "hidden_group_people");
  const hidden = hiddenById(hiddenPeople.data);
  return permissionPeople(
    ((members.data ?? []) as unknown as PermissionMemberRow[]).map((m) => ({ ...m, profiles: fillPerson(m.profiles, m.profile_id, hidden) })),
    (grants.data ?? []) as { profile_id: string; permission: string }[],
    teams,
  );
}

/** Who the permissions are given to: one member, or everyone on one team. */
type Holder = { table: "group_member_permissions"; column: "profile_id"; id: string } | { table: "team_permissions"; column: "team_id"; id: string };

/**
 * Writes the difference between a holder's permissions and the new ticks, and stops at the first
 * write that fails or that the policies refused: a refused insert or delete changes no row and
 * reports no error, so a short count is a failure too.
 */
async function savePermissionChanges(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  holder: Holder,
  before: readonly GroupPermission[],
  after: ReadonlySet<GroupPermission>,
): Promise<WriteResult> {
  const route = holder.table === "team_permissions" ? TEAMS : PERMISSIONS;
  const message = "Couldn't save the permissions. Reload the page and try again.";
  const held = new Set(before);
  const added = GROUP_PERMISSIONS.filter((p) => after.has(p) && !held.has(p));
  const removed = GROUP_PERMISSIONS.filter((p) => !after.has(p) && held.has(p));

  if (added.length > 0) {
    const { data, error } = await client
      .from(holder.table)
      .insert(added.map((permission) => ({ group_id: groupId, [holder.column]: holder.id, permission, granted_by: viewer.userId })))
      .select("permission");
    if (error || (data?.length ?? 0) !== added.length) {
      logError("Permissions grant failed", error ?? { code: "no_rows" }, { route, step: "insert" });
      return refused(message);
    }
  }
  if (removed.length > 0) {
    const { data, error } = await client
      .from(holder.table)
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq(holder.column, holder.id)
      .in("permission", removed)
      .select("permission");
    if (error || (data?.length ?? 0) !== removed.length) {
      logError("Permissions removal failed", error ?? { code: "no_rows" }, { route, step: "delete" });
      return { ok: false, message, ...(added.length > 0 && { changed: true as const }) };
    }
  }
  return { ok: true };
}

export function savePermissions(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  personId: string,
  before: readonly GroupPermission[],
  after: ReadonlySet<GroupPermission>,
): Promise<WriteResult> {
  return savePermissionChanges(client, viewer, groupId, { table: "group_member_permissions", column: "profile_id", id: personId }, before, after);
}

export function saveTeamPermissions(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  teamId: string,
  before: readonly GroupPermission[],
  after: ReadonlySet<GroupPermission>,
): Promise<WriteResult> {
  return savePermissionChanges(client, viewer, groupId, { table: "team_permissions", column: "team_id", id: teamId }, before, after);
}

export function createSupabaseGroupSettings(client: SupabaseClient): GroupSettingsBackend {
  return {
    groupDetails: (viewer, groupId) => readGroupDetails(client, viewer, groupId),
    saveGroupDetails: (viewer, groupId, save) => saveGroupDetails(client, viewer, groupId, save),
    prayerTeamSetting: (viewer, groupId) => readPrayerTeamSetting(client, viewer, groupId),
    setPrayerTeam: (viewer, groupId, teamId) => setPrayerTeam(client, viewer, groupId, teamId),
    groupPrivacy: (viewer, groupId) => readGroupPrivacy(client, viewer, groupId),
    setGroupPrivate: (viewer, groupId, isPrivate) => setGroupPrivate(client, viewer, groupId, isPrivate),
    setJoinPolicy: (viewer, groupId, policy) => setJoinPolicy(client, viewer, groupId, policy),
    groupPermissions: (viewer, groupId) => readGroupPermissions(client, viewer, groupId),
    savePermissions: (viewer, groupId, personId, before, after) => savePermissions(client, viewer, groupId, personId, before, after),
    saveTeamPermissions: (viewer, groupId, teamId, before, after) => saveTeamPermissions(client, viewer, groupId, teamId, before, after),
  };
}
