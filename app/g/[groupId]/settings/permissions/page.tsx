import { ErrorState } from "@/components/states/ErrorState";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import type { GroupPermission } from "@/lib/groups/permissions";
import type { PermissionTeam } from "@/lib/groups/permissionSources";
import { requireGroupSettingsAccess } from "@/lib/groups/server";
import { displayName } from "@/lib/names";
import { fillProfiles, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { groupPageTitle } from "@/lib/pageTitle";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { PermissionsManager, type PermissionPerson } from "./PermissionsManager";

export const generateMetadata = groupPageTitle("Permissions");

type MemberRow = {
  profile_id: string;
  role: string;
  profiles: {
    first_name: string | null;
    last_name: string | null;
    preferred_name: string | null;
    suffix: string | null;
    has_login: boolean;
  } | null;
};

export default async function GroupPermissionsSettingsPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireGroupSettingsAccess(groupId, "/settings/permissions");
  const supabase = await createClient();

  // The permission rows, a person's and a team's, are read only to show them;
  // who may do what is decided by has_group_permission() in the database.
  const [members, permissions, teamPermissions, hiddenPeople] = await Promise.all([
    supabase
      .from("group_members")
      .select("profile_id, role, profiles(first_name, last_name, preferred_name, suffix, has_login)")
      .eq("group_id", group.id),
    supabase.from("group_member_permissions").select("profile_id, permission").eq("group_id", group.id),
    fetchAll((from, to) =>
      supabase
        .from("team_permissions")
        .select("team_id, permission")
        .eq("group_id", group.id)
        .order("team_id")
        .order("permission")
        .range(from, to),
    ),
    readHiddenPeople(),
  ]);
  const teamIds = [...new Set((teamPermissions.data ?? []).map((row) => row.team_id))];
  const [teams, seats] =
    teamIds.length > 0
      ? await Promise.all([
          supabase.from("teams").select("id, name").eq("group_id", group.id).in("id", teamIds),
          fetchAll((from, to) =>
            supabase
              .from("team_members")
              .select("team_id, profile_id")
              .in("team_id", teamIds)
              .order("team_id")
              .order("profile_id")
              .range(from, to),
          ),
        ])
      : [
          { data: [], error: null },
          { data: [], error: null },
        ];

  const header = (
    <PageHeader title="Permissions" subtitle={`Give members parts of a leader's job in ${group.name}. Leaders have every permission, and a team can give its members some.`} />
  );
  const failure = members.error ?? permissions.error ?? teamPermissions.error ?? teams.error ?? seats.error;
  if (failure || !hiddenPeople) {
    if (failure) {
      logError("Failed to load permissions", failure, {
        route: "/g/[groupId]/settings/permissions",
      });
    }
    return (
      <PageContainer>
        {header}
        <ErrorState thing="permissions" />
      </PageContainer>
    );
  }

  const ticks = new Map<string, GroupPermission[]>();
  for (const { profile_id, permission } of permissions.data ?? []) {
    ticks.set(profile_id, [...(ticks.get(profile_id) ?? []), permission]);
  }

  const teamById = new Map<string, { name: string; permissions: GroupPermission[] }>();
  for (const team of teams.data ?? []) teamById.set(team.id, { name: team.name, permissions: [] });
  for (const { team_id, permission } of teamPermissions.data ?? []) teamById.get(team_id)?.permissions.push(permission);
  const teamsOf = new Map<string, PermissionTeam[]>();
  for (const { team_id, profile_id } of seats.data ?? []) {
    const team = teamById.get(team_id);
    if (team) teamsOf.set(profile_id, [...(teamsOf.get(profile_id) ?? []), team]);
  }

  // Leaders hold every permission already, and a permission is no use to a
  // member who cannot sign in, so neither is listed.
  const people: PermissionPerson[] = fillProfiles(
    (members.data ?? []) as unknown as MemberRow[],
    hiddenById(hiddenPeople),
  )
    .filter((m) => m.role !== "leader" && m.profiles?.has_login !== false)
    .map((m) => ({
      id: m.profile_id,
      name: displayName(m.profiles),
      permissions: ticks.get(m.profile_id) ?? [],
      teams: teamsOf.get(m.profile_id) ?? [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PageContainer>
      {header}
      <PermissionsManager groupId={group.id} people={people} />
    </PageContainer>
  );
}
