import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ChevronRight, HandHelping } from "lucide-react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { RoleRoster, type RosterMember } from "@/components/serving/RoleRoster";
import { TeamDot } from "@/components/serving/TeamDot";
import { formatServingDate, teamServiceDates, todayIn } from "@/lib/serving/dates";
import { personName } from "@/lib/serving/display";
import { groupPath } from "@/lib/groups/active";
import { fillProfiles, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { requireActiveGroup } from "@/lib/groups/server";
import { can } from "@/lib/groups/permissions";
import type { MemberGroup, ServingTeamSettings } from "@/lib/types";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { readList } from "@/lib/supabase/readList";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { groupPageTitle } from "@/lib/pageTitle";
import { requestCardLine, type TeamAccess } from "@/lib/serving/teamRequests";

export const generateMetadata = groupPageTitle("Serving");

// PostgREST embeds the joined profile as a to-one object.
type RosterRow = {
  team_id: string;
  profile_id: string;
  is_leader: boolean;
  profiles: Omit<RosterMember, "is_leader"> & { role: string | null } | null;
};

const SECTION_HEADING = "text-base font-bold uppercase tracking-widest text-muted-foreground mb-4";

function TeamLeadBadge() {
  return (
    <span className="text-sm font-semibold text-brand-accent-text border border-brand-accent/40 rounded px-1.5 py-0.5">
      Team lead
    </span>
  );
}

/** "3 of 8 dates covered · next open Sun, Nov 8", from the dates in the team's window. */
function coverageLine(window: string[], covered: Set<string>, today: string): string {
  const coveredCount = window.filter((d) => covered.has(d)).length;
  const nextOpen = window.find((d) => !covered.has(d));
  const summary = `${coveredCount} of ${window.length} dates covered`;
  return nextOpen ? `${summary} · next open ${formatServingDate(nextOpen, today)}` : summary;
}

export default async function ServingPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireActiveGroup(groupId);
  const supabase = await createClient();
  const user = await getOptionalUser();

  if (!user) redirect("/login");

  const managesTeams = can(group, "teams");
  const teamsHref = groupPath(group.id, "/settings/teams");
  const today = todayIn(await getOrgTimeZone());

  const teams = readList<MemberGroup>(
    await supabase
      .from("teams")
      .select("*")
      .eq("group_id", group.id)
      .order("display_order"),
    "teams"
  );
  const teamIds = (teams ?? []).map((t) => t.id);

  const [accessRead, settingsRead, rosterRead, membershipRead, signupRead, hiddenPeople] = await Promise.all([
    // Whether sign-ups are on, and what the viewer may open and see, for every
    // team: the settings rows below come only for the teams whose dates they see.
    supabase.rpc("serving_team_access", { _group_id: group.id }),
    supabase.from("serving_team_settings").select("*").in("team_id", teamIds),
    fetchAll((from, to) =>
      supabase
        .from("team_members")
        .select(
          "team_id, profile_id, is_leader, profiles(id, role, first_name, last_name, preferred_name, suffix, avatar_url)"
        )
        .in("team_id", teamIds)
        .order("team_id")
        .order("profile_id")
        .range(from, to)
    ),
    supabase
      .from("team_members")
      .select("team_id, is_leader")
      .eq("profile_id", user.id)
      .in("team_id", teamIds),
    fetchAll((from, to) =>
      supabase
        .from("serving_signups")
        .select("team_id, service_date")
        .in("team_id", teamIds)
        .gte("service_date", today)
        .order("team_id")
        .order("service_date")
        .range(from, to)
    ),
    readHiddenPeople(),
  ]);
  const accessRows = readList(accessRead, "serving team access") as TeamAccess[] | null;
  const settingsRows = readList(settingsRead, "serving team settings") as ServingTeamSettings[] | null;
  const rosterRows = readList(rosterRead, "team rosters") as unknown as RosterRow[] | null;
  const rosterList = rosterRows && hiddenPeople && fillProfiles(rosterRows, hiddenById(hiddenPeople));
  const memberships = readList(membershipRead, "own team memberships");
  const signups = readList(signupRead, "upcoming serving signups");

  const header = (
    <PageHeader
      title="Serving"
      subtitle="Sign up to serve, and see who is on each team."
    />
  );

  if (!teams || !accessRows || !settingsRows || !rosterList || !memberships || !signups) {
    return (
      <PageContainer>
        {header}
        <ErrorState thing="serving teams" />
      </PageContainer>
    );
  }

  const settingsMap = new Map(settingsRows.map((s) => [s.team_id, s]));
  const membershipMap = new Map(memberships.map((m) => [m.team_id, m.is_leader as boolean]));

  // Private buckets: exchange stored avatar URLs for signed URLs
  // before the roster reaches RoleRoster's AvatarImage renders.
  const signedAvatars = await mintSignedUrls(
    rosterList.map((r) => r.profiles?.avatar_url),
  );
  rosterList.forEach((r, i) => {
    if (r.profiles) r.profiles.avatar_url = signedAvatars[i];
  });

  // Roster per team (RLS already hides everyone else the viewer can't be told of).
  // Team leads float to the top, then alphabetical by name.
  const rosters = new Map<string, RosterMember[]>();
  for (const row of rosterList) {
    // Skip un-onboarded household peers (no name yet, not real roster members).
    if (!row.profiles || row.profiles.role === "pending") continue;
    const list = rosters.get(row.team_id) ?? [];
    list.push({ ...row.profiles, is_leader: row.is_leader });
    rosters.set(row.team_id, list);
  }
  for (const list of rosters.values()) {
    list.sort((a, b) =>
      a.is_leader !== b.is_leader
        ? a.is_leader
          ? -1
          : 1
        : personName(a).localeCompare(personName(b))
    );
  }

  const accessMap = new Map(accessRows.map((a) => [a.team_id, a]));
  const isEnabled = (id: string) => accessMap.get(id)?.signups_on === true;
  // Signup teams and roster-only teams. With sign-ups off, a team is also
  // listed for the people on it, the people who can edit it, everyone while it
  // takes requests, and a person whose request waits: the card is their way to
  // the team's page.
  const signupTeams = teams.filter((t) => isEnabled(t.id));
  const rosterTeams = teams.filter(
    (t) =>
      !isEnabled(t.id) &&
      (t.is_serving_role ||
        managesTeams ||
        membershipMap.has(t.id) ||
        t.join_requests_open ||
        !!accessMap.get(t.id)?.request_asked_at)
  );

  const coveredByTeam = new Map<string, Set<string>>();
  for (const s of signups) {
    const covered = coveredByTeam.get(s.team_id) ?? new Set<string>();
    covered.add(s.service_date);
    coveredByTeam.set(s.team_id, covered);
  }

  if (signupTeams.length === 0 && rosterTeams.length === 0) {
    return (
      <PageContainer>
        {header}
        <EmptyState
          icon={HandHelping}
          message="No teams are serving yet."
          action={
            managesTeams ? (
              <div className="flex flex-col items-center gap-4">
                <p className="text-base text-muted-foreground">
                  On Teams, edit a team and turn on Serving role, then let people sign up in its Team settings.
                </p>
                <Button nativeButton={false} render={<Link href={teamsHref} />}>
                  Go to Teams
                </Button>
              </div>
            ) : undefined
          }
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {header}

      {signupTeams.length > 0 && (
        <section className="mb-12">
          <h2 className={SECTION_HEADING}>Sign up to serve</h2>
          <ul className="space-y-4">
            {signupTeams.map((team) => {
              const access = accessMap.get(team.id);
              // Read only by someone who sees the team's dates.
              const settings = access?.sees_dates ? settingsMap.get(team.id) : undefined;
              const requestLine = requestCardLine(team.join_requests_open, access);
              const isTeamLead = membershipMap.get(team.id) === true;
              const isMember = membershipMap.has(team.id);
              const members = rosters.get(team.id) ?? [];
              return (
                <li key={team.id}>
                  <Link href={groupPath(group.id, `/serving/${team.id}`)} className="block">
                    <Card className="hover:border-brand-primary/50 transition-colors">
                      <CardContent className="py-5">
                        <div className="flex items-center gap-4">
                          <TeamDot color={team.color} />
                          <div className="flex-1 min-w-0">
                            <p className="text-xl font-semibold flex flex-wrap items-center gap-2">
                              {team.name}
                              {isTeamLead && <TeamLeadBadge />}
                            </p>
                            {settings && (
                              <p className="text-base text-muted-foreground">
                                {coverageLine(
                                  teamServiceDates(settings, today),
                                  coveredByTeam.get(team.id) ?? new Set(),
                                  today
                                )}
                              </p>
                            )}
                            {isMember && !isTeamLead && (
                              <p className="text-base text-muted-foreground">You&apos;re on this team</p>
                            )}
                            {requestLine && <p className="text-base text-muted-foreground">{requestLine}</p>}
                          </div>
                          <ChevronRight className="h-6 w-6 text-muted-foreground shrink-0" aria-hidden="true" />
                        </div>
                        {members.length > 0 && (
                          <div className="mt-4 min-w-0 pl-8">
                            <RoleRoster members={members} />
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {rosterTeams.length > 0 && (
        <section className="mb-12">
          <h2 className={SECTION_HEADING}>Teams</h2>
          <ul className="space-y-4">
            {rosterTeams.map((team) => {
              const members = rosters.get(team.id) ?? [];
              const isMember = membershipMap.has(team.id);
              const access = accessMap.get(team.id);
              const canOpen = access?.can_open === true;
              const requestLine = requestCardLine(team.join_requests_open, access);
              const card = (
                <Card className={canOpen ? "hover:border-brand-primary/50 transition-colors" : undefined}>
                  <CardContent className="py-5">
                    <div className="flex items-center gap-4">
                      <TeamDot color={team.color} />
                      <div className="flex-1 min-w-0">
                        <p className="text-xl font-semibold flex flex-wrap items-center gap-2">
                          {team.name}
                          {membershipMap.get(team.id) === true && <TeamLeadBadge />}
                        </p>
                        {team.description && (
                          <p className="text-base text-muted-foreground">{team.description}</p>
                        )}
                        {isMember && membershipMap.get(team.id) !== true && (
                          <p className="text-base text-muted-foreground">You&apos;re on this team</p>
                        )}
                        {requestLine && <p className="text-base text-muted-foreground">{requestLine}</p>}
                      </div>
                      {canOpen && (
                        <ChevronRight className="h-6 w-6 text-muted-foreground shrink-0" aria-hidden="true" />
                      )}
                    </div>
                    <div className="mt-4 min-w-0 pl-8">
                      <RoleRoster members={members} showAll={canOpen ? undefined : { teamName: team.name }} />
                    </div>
                  </CardContent>
                </Card>
              );
              return (
                <li key={team.id}>
                  {canOpen ? (
                    <Link href={groupPath(group.id, `/serving/${team.id}`)} className="block">
                      {card}
                    </Link>
                  ) : (
                    card
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </PageContainer>
  );
}
