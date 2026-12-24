import { redirect } from "next/navigation";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { groupPath } from "@/lib/groups/active";
import { getGroupCalendar, GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import { requireGroupSettingsAccess } from "@/lib/groups/server";
import { getGroupSettings } from "@/lib/groups/settings";
import { getMessagesOn } from "@/lib/messages/web";
import { getPrayerTeam } from "@/lib/groups/prayerTeam";
import { displayName } from "@/lib/names";
import { fillProfiles, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { groupPageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import { groupReminders } from "@/lib/events/reminders";
import { GroupDetailsForm } from "./GroupDetailsForm";
import { PrayerTeamCard, type PrayerTeamOption } from "./PrayerTeamCard";
import { logError } from "@/lib/log";

export const generateMetadata = groupPageTitle("Details");

type TeamRow = {
  id: string;
  name: string;
  team_members: { profile_id: string; profiles: { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null } | null }[];
};

export default async function GroupDetailsSettingsPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireGroupSettingsAccess(groupId, "/settings/details");

  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id")
    .eq("id", user.id)
    .single();
  if (!profile) redirect("/dashboard");

  const [{ data: details, error }, calendar, settings, prayerTeam, teamsRead, messagesOn, hiddenPeople] = await Promise.all([
    supabase.from("groups").select("name, description").eq("id", group.id).maybeSingle(),
    getGroupCalendar(supabase, profile.org_id, group.id),
    getGroupSettings(supabase, profile.org_id, group.id),
    getPrayerTeam(supabase, profile.org_id, group.id).catch(() => undefined),
    supabase
      .from("teams")
      .select("id, name, team_members(profile_id, profiles(first_name, last_name, preferred_name, suffix))")
      .eq("org_id", profile.org_id)
      .eq("group_id", group.id)
      .order("display_order"),
    getMessagesOn(),
    readHiddenPeople(),
  ]);
  if (error) logError("Failed to load the group's details", error, { route: "/g/[groupId]/settings/details" });
  if (teamsRead.error) logError("Failed to load the group's teams", teamsRead.error, { route: "/g/[groupId]/settings/details" });
  const teams: PrayerTeamOption[] | null = teamsRead.error || !hiddenPeople
    ? null
    : ((teamsRead.data ?? []) as unknown as TeamRow[]).map((t) => {
        const people = fillProfiles(t.team_members, hiddenById(hiddenPeople));
        const memberNames = people.flatMap((m) => (m.profiles ? [displayName(m.profiles)] : [])).sort();
        return { id: t.id, name: t.name, memberNames, hiddenCount: t.team_members.length - memberNames.length };
      });

  return (
    <PageContainer size="reading">
      <PageHeader title="Details" subtitle={`Changes here apply to ${group.name} only.`} />
      {details ? (
        <GroupDetailsForm
          groupId={group.id}
          cancelHref={groupPath(group.id, "/dashboard")}
          initialName={details.name}
          initialDescription={details.description}
          initialFields={{
            color: calendar?.color ?? GROUP_DEFAULT_COLOR,
            calendar: {
              calendar_meeting_details: settings.calendar_meeting_details,
              calendar_event_notes: settings.calendar_event_notes,
              calendar_event_location: settings.calendar_event_location,
            },
            reminders: groupReminders(settings),
            supperClub: settings.supper_club_enabled,
            aboutHosting: settings.supper_about_hosting ?? "",
            chat: settings.chat_enabled,
          }}
          messagesOn={messagesOn}
        />
      ) : (
        <ErrorState thing="this group's details" />
      )}
      <div className="mt-8">
        {teams && prayerTeam !== undefined ? (
          <PrayerTeamCard
            groupId={group.id}
            teams={teams}
            currentId={prayerTeam?.id ?? null}
            teamsHref={groupPath(group.id, "/settings/teams")}
          />
        ) : (
          <ErrorState thing="the prayer team setting" />
        )}
      </div>
    </PageContainer>
  );
}
