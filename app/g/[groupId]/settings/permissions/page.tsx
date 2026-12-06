import { ErrorState } from "@/components/states/ErrorState";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import type { GroupPermission } from "@/lib/groups/permissions";
import { requireGroupSettingsAccess } from "@/lib/groups/server";
import { displayName } from "@/lib/names";
import { groupPageTitle } from "@/lib/pageTitle";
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

  // The permission rows are read only to show the ticks; who may do what is
  // decided by has_group_permission() in the database.
  const [members, permissions] = await Promise.all([
    supabase
      .from("group_members")
      .select("profile_id, role, profiles(first_name, last_name, preferred_name, suffix, has_login)")
      .eq("group_id", group.id),
    supabase.from("group_member_permissions").select("profile_id, permission").eq("group_id", group.id),
  ]);

  const header = (
    <PageHeader title="Permissions" subtitle={`Give members parts of a leader's job in ${group.name}. Leaders have every permission.`} />
  );
  if (members.error || permissions.error) {
    logError("Failed to load permissions", members.error ?? permissions.error, {
      route: "/g/[groupId]/settings/permissions",
    });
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

  // Leaders hold every permission already, and a permission is no use to a
  // member who cannot sign in, so neither is listed.
  const people: PermissionPerson[] = ((members.data ?? []) as unknown as MemberRow[])
    .filter((m) => m.role !== "leader" && m.profiles?.has_login !== false)
    .map((m) => ({ id: m.profile_id, name: displayName(m.profiles), permissions: ticks.get(m.profile_id) ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PageContainer>
      {header}
      <PermissionsManager groupId={group.id} people={people} />
    </PageContainer>
  );
}
