import { ErrorState } from "@/components/states/ErrorState";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { isGroupAbility, type GroupAbility } from "@/lib/groups/abilities";
import { requireGroupSettingsLeader } from "@/lib/groups/server";
import { displayName } from "@/lib/names";
import { groupPageTitle } from "@/lib/pageTitle";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { AbilitiesManager, type AbilityPerson } from "./AbilitiesManager";

export const generateMetadata = groupPageTitle("Abilities");

type MemberRow = {
  profile_id: string;
  role: string;
  profiles: { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null } | null;
};

export default async function GroupAbilitiesSettingsPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireGroupSettingsLeader(groupId);
  const supabase = await createClient();

  // The ability rows are read only to show the ticks; who may do what is
  // decided by has_group_ability() in the database.
  const [members, abilities] = await Promise.all([
    supabase
      .from("group_members")
      .select("profile_id, role, profiles(first_name, last_name, preferred_name, suffix)")
      .eq("group_id", group.id),
    supabase.from("group_member_abilities").select("profile_id, ability").eq("group_id", group.id),
  ]);

  const header = (
    <PageHeader title="Abilities" subtitle={`Give members parts of a leader's job in ${group.name}.`} />
  );
  if (members.error || abilities.error) {
    logError("Failed to load abilities", members.error ?? abilities.error, {
      route: "/g/[groupId]/settings/abilities",
    });
    return (
      <PageContainer>
        {header}
        <ErrorState thing="abilities" />
      </PageContainer>
    );
  }

  const ticks = new Map<string, GroupAbility[]>();
  for (const { profile_id, ability } of abilities.data ?? []) {
    if (isGroupAbility(ability)) ticks.set(profile_id, [...(ticks.get(profile_id) ?? []), ability]);
  }

  // Leaders hold every ability already, so only members are listed.
  const people: AbilityPerson[] = ((members.data ?? []) as unknown as MemberRow[])
    .filter((m) => m.role !== "leader")
    .map((m) => ({ id: m.profile_id, name: displayName(m.profiles), abilities: ticks.get(m.profile_id) ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <PageContainer>
      {header}
      <AbilitiesManager groupId={group.id} people={people} />
    </PageContainer>
  );
}
