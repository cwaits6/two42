import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { GROUP_DEFAULT_COLOR, groupColor } from "@/lib/groups/calendar";
import type { ActiveGroup, GroupRole } from "@/lib/groups/active";
import type { GroupPermission } from "@/lib/groups/permissions";
import { logError } from "@/lib/log";

type MembershipRow = {
  group_id: string;
  role: string;
  joined_at: string;
  groups: { name: string } | { name: string }[] | null;
};

type CalendarRow = { group_id: string; color: string | null; created_at: string; id: string };

function toRole(value: string): GroupRole {
  return value === "leader" ? "leader" : "member";
}

function groupName(row: MembershipRow): string {
  const embedded = Array.isArray(row.groups) ? row.groups[0] : row.groups;
  return embedded?.name ?? "Group";
}

/**
 * The viewer's groups, ordered by joined_at so "first membership" is
 * deterministic. A group's color is its calendar's color (the first
 * calendar by created_at), Clay when the group has none. The value reaches
 * CSS, so it goes through groupColor(). Permissions come from
 * my_group_permissions(), which asks has_group_permission() for each one, so a
 * leader's list holds all of them. The client is a parameter and so
 * untyped as to privilege; `orgId` must be the caller's already-validated org and the
 * predicate is mandatory. A query error is thrown rather than reported as
 * an empty list, so a database failure cannot read as "not a member".
 */
export async function loadGroupMemberships(
  client: SupabaseClient<Database>,
  opts: { profileId: string; orgId: string }
): Promise<ActiveGroup[]> {
  const { data, error } = await client
    .from("group_members")
    .select("group_id, role, joined_at, groups(name)")
    .eq("profile_id", opts.profileId)
    .eq("org_id", opts.orgId)
    .order("joined_at")
    .order("group_id");

  if (error) {
    logError("Failed to load group memberships", error);
    throw new Error("Failed to load group memberships");
  }

  const rows = (data ?? []) as MembershipRow[];
  if (rows.length === 0) return [];

  const { data: calendars, error: calendarError } = await client
    .from("event_calendars")
    .select("group_id, color, created_at, id")
    .eq("org_id", opts.orgId)
    .in(
      "group_id",
      rows.map((row) => row.group_id)
    )
    .order("created_at")
    .order("id");

  if (calendarError) {
    logError("Failed to load group calendars", calendarError);
    throw new Error("Failed to load group calendars");
  }

  const { data: permissionRows, error: permissionError } = await client.rpc("my_group_permissions", {
    _org_id: opts.orgId,
  });

  if (permissionError) {
    logError("Failed to load group permissions", permissionError);
    throw new Error("Failed to load group permissions");
  }

  const permissions = new Map<string, GroupPermission[]>();
  for (const { group_id, permission } of permissionRows ?? []) {
    permissions.set(group_id, [...(permissions.get(group_id) ?? []), permission]);
  }

  const colors = new Map<string, string>();
  for (const calendar of (calendars ?? []) as CalendarRow[]) {
    if (colors.has(calendar.group_id)) continue;
    colors.set(calendar.group_id, groupColor(calendar.color));
  }

  return rows.map((row) => ({
    id: row.group_id,
    name: groupName(row),
    color: colors.get(row.group_id) ?? GROUP_DEFAULT_COLOR,
    role: toRole(row.role),
    permissions: permissions.get(row.group_id) ?? [],
  }));
}
