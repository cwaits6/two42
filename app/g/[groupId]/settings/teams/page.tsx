import { redirect } from "next/navigation";
import { ErrorState } from "@/components/states/ErrorState";
import { requireGroupSettingsAccess } from "@/lib/groups/server";
import { isGroupLeader } from "@/lib/groups/permissions";
import { getPrayerTeam } from "@/lib/groups/prayerTeam";
import { getGroupSettings } from "@/lib/groups/settings";
import { groupPageTitle } from "@/lib/pageTitle";
import { defaultServingLinkMode } from "@/lib/serving/config";
import { todayIn } from "@/lib/serving/dates";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { logError } from "@/lib/log";
import { ServingLinkModeForm } from "./ServingLinkModeForm";
import { ServingStats } from "./ServingStats";
import { getMessagesOn } from "@/lib/messages/web";
import { TeamsManager } from "./TeamsManager";

export const generateMetadata = groupPageTitle("Teams");

export default async function GroupTeamsSettingsPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireGroupSettingsAccess(groupId, "/settings/teams");
  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id")
    .eq("id", user.id)
    .single();
  if (!profile) redirect("/dashboard");

  const isLeader = isGroupLeader(group);
  const [settings, zone, prayerTeam, { data: ledRows, error: ledError }, messagesOn] = await Promise.all([
    // getGroupSettings logs its own failure; the section reports it.
    getGroupSettings(supabase, profile.org_id, group.id).catch(() => null),
    getOrgTimeZone(),
    // getPrayerTeam logs its own failure; undefined keeps every roster leader-only.
    getPrayerTeam(supabase, profile.org_id, group.id).catch(() => undefined),
    supabase
      .from("team_members")
      .select("team_id")
      .eq("org_id", profile.org_id)
      .eq("profile_id", user.id)
      .eq("is_leader", true),
    getMessagesOn(),
  ]);
  // Without it the viewer is treated as leading no team: a lead loses only the
  // prayer team's roster here, and keeps it on the team's serving page.
  if (ledError) logError("led teams read failed", ledError, { route: "/g/[groupId]/settings/teams" });

  return (
    <TeamsManager
      groupId={group.id}
      groupName={group.name}
      prayerTeamId={prayerTeam === undefined ? undefined : (prayerTeam?.id ?? null)}
      isLeader={isLeader}
      ledTeamIds={(ledRows ?? []).map((r) => r.team_id)}
      messagesOn={messagesOn}
    >
      {/* The serving email setting is a group setting, which only leaders change. */}
      {isLeader && (
        <section className="mt-10 space-y-6" aria-labelledby="serving-emails-heading">
          <h2 id="serving-emails-heading" className="text-2xl font-bold text-brand-primary-text">
            Serving emails
          </h2>
          {settings ? (
            <div className="rounded-2xl border border-border bg-card p-6">
              <ServingLinkModeForm
                groupId={group.id}
                initialMode={settings.serving_link_mode ?? defaultServingLinkMode()}
              />
            </div>
          ) : (
            <ErrorState thing="the serving email setting" />
          )}
        </section>
      )}
      <div className="mt-10">
        <ServingStats groupId={group.id} today={todayIn(zone)} />
      </div>
    </TeamsManager>
  );
}
