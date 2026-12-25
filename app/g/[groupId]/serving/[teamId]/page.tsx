import { createClient, createServiceClient } from "@/lib/supabase/server";
import { notFound, redirect } from "next/navigation";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { groupPath } from "@/lib/groups/active";
import { fillProfiles, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { requireActiveGroup } from "@/lib/groups/server";
import { can, isGroupLeader, PERMISSION_COPY, teamRosterAccess } from "@/lib/groups/permissions";
import { teamGivenPermissions } from "@/lib/groups/permissionSources";
import { getPrayerTeam } from "@/lib/groups/prayerTeam";
import { ownSignupLabel, personName, signupDisplayName, spouseFirstName } from "@/lib/serving/display";
import {
  DEFAULT_TEAM_DATES,
  openDatesLine,
  pastServiceDates,
  teamServiceDates,
  todayIn,
} from "@/lib/serving/dates";
import { toAssignable } from "@/lib/serving/assignable";
import { spousesOnTeam } from "@/lib/serving/couple";
import { peopleOn, whoStays, type AttendeeRow } from "@/lib/serving/ownPart";
import { findSpouse } from "@/lib/serving/server";
import {
  ServingSchedule,
  type ScheduleEntry,
} from "@/components/serving/ServingSchedule";
import { ServingHistory, type HistoryEntry } from "@/components/serving/ServingHistory";
import { EmailTeamButton } from "@/components/serving/EmailTeamButton";
import { TeamNote } from "@/components/serving/TeamNote";
import { teamNote, type TeamNote as TeamNoteView, type TeamNoteRow } from "@/lib/serving/teamNote";
import { ChatEntry } from "@/components/messages/ChatEntry";
import { getMessagesOn } from "@/lib/messages/web";
import { ServingSettingsDialog } from "@/components/serving/ServingSettingsDialog";
import { TeamDot } from "@/components/serving/TeamDot";
import type { RosterMember } from "@/components/serving/RoleRoster";
import { TeamMemberList } from "@/components/serving/TeamMemberList";
import {
  TeamRoster,
  type TeamRosterMember,
  type TeamRosterPerson,
} from "@/components/serving/TeamRoster";
import { mintSignedUrls } from "@/lib/storage/read";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { readList } from "@/lib/supabase/readList";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { groupPageTitle } from "@/lib/pageTitle";
import { logError } from "@/lib/log";

export const generateMetadata = groupPageTitle("Serving");

interface AttendeeProfile {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  family_id: string | null;
  relationship: string | null;
}

type RosterProfile = TeamRosterPerson & { role: string };

const byName = (a: TeamRosterPerson, b: TeamRosterPerson) =>
  personName(a).localeCompare(personName(b));

const SIGNUP_SELECT =
  "id, service_date, created_by, assigned_by, serving_signup_attendees(profile_id, profiles(id, first_name, last_name, preferred_name, suffix, family_id, relationship))";

const ROSTER_PROFILE =
  "profiles(id, role, first_name, last_name, preferred_name, suffix, avatar_url, family_id, relationship, has_login)";

export default async function ServingSchedulePage({
  params,
}: {
  params: Promise<{ groupId: string; teamId: string }>;
}) {
  const { groupId, teamId } = await params;
  const group = await requireActiveGroup(groupId);
  const servingHref = groupPath(group.id, "/serving");
  const supabase = await createClient();
  const user = await getOptionalUser();

  if (!user) redirect("/login");

  const [{ data: profile }, { data: team }, { data: settings }, messagesOn] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("id, org_id, role, family_id, relationship, first_name, last_name, preferred_name, suffix")
        .eq("id", user.id)
        .single(),
      supabase
        .from("teams")
        .select("id, name, description, color, chat_enabled")
        .eq("id", teamId)
        .eq("group_id", group.id)
        .maybeSingle(),
      supabase
        .from("serving_team_settings")
        .select("*")
        .eq("team_id", teamId)
        .maybeSingle(),
      getMessagesOn(),
    ]);

  if (!profile || profile.role === "pending") redirect("/dashboard");
  if (!team) notFound();

  const managesTeams = can(group, "teams");

  const [{ data: membership }, prayerTeam, { data: givenRows, error: givenError }] = await Promise.all([
    supabase
      .from("team_members")
      .select("is_leader")
      .eq("profile_id", user.id)
      .eq("team_id", teamId)
      .maybeSingle(),
    // getPrayerTeam logs its own failure; undefined is treated as this team.
    getPrayerTeam(supabase, profile.org_id, group.id).catch(() => undefined),
    supabase.from("team_permissions").select("permission").eq("team_id", teamId).eq("group_id", group.id),
  ]);
  // Unread, the team is treated as giving permissions, which keeps its roster a leader's.
  if (givenError) logError("team permissions read failed", givenError, { route: "/g/[groupId]/serving/[teamId]" });
  const given = givenError
    ? undefined
    : teamGivenPermissions([{ name: team.name, permissions: (givenRows ?? []).map((row) => row.permission) }]);
  const givesPermissions = given === undefined ? undefined : given.length > 0;

  const isMember = !!membership;
  const isTeamLead = membership?.is_leader === true;
  const canManageServing = managesTeams || isTeamLead;
  const canManageRoster =
    teamRosterAccess({
      isLeader: isGroupLeader(group),
      managesTeams,
      isTeamLead,
      isPrayerTeam: prayerTeam === undefined ? undefined : prayerTeam?.id === teamId,
      carriesPermissions: givesPermissions,
    }) !== null;
  // A team with signups off is a roster only, so it is reachable only by the
  // people who can change that roster or turn signups on.
  if (!settings?.enabled && !canManageServing) redirect(servingHref);

  // Everyone can view the schedule/roster read-only; only team members,
  // team leads, and people who manage teams can actually claim a date.
  const canSignUp = isMember || isTeamLead || managesTeams;

  const [{ data: memberRead, error: memberError }, { data: groupRead, error: groupError }, hiddenPeople] =
    await Promise.all([
      fetchAll((from, to) =>
        supabase
          .from("team_members")
          .select(`profile_id, is_leader, ${ROSTER_PROFILE}`)
          .eq("team_id", teamId)
          .order("profile_id")
          .range(from, to)
      ),
      canManageRoster
        ? fetchAll((from, to) =>
            supabase
              .from("group_members")
              .select(`profile_id, ${ROSTER_PROFILE}`)
              .eq("group_id", group.id)
              .order("profile_id")
              .range(from, to)
          )
        : Promise.resolve({ data: [], error: null }),
      readHiddenPeople(),
    ]);
  const hidden = hiddenById(hiddenPeople ?? []);
  // The to-one embeds read as arrays in the inferred type.
  const memberRows = fillProfiles(
    (memberRead ?? []) as unknown as { profile_id: string; is_leader: boolean; profiles: RosterProfile | null }[],
    hidden,
  );
  const groupRows = fillProfiles(
    (groupRead ?? []) as unknown as { profile_id: string; profiles: RosterProfile | null }[],
    hidden,
  );
  // A failed read would otherwise render as an empty roster or an empty
  // group, and the add mode's empty-state copy would state that as fact.
  const rosterUnavailable = !!(memberError || groupError) || !hiddenPeople;
  if (memberError) logError("team roster read failed", memberError, { route: "/g/[groupId]/serving/[teamId]" });
  if (groupError) logError("team roster group read failed", groupError, { route: "/g/[groupId]/serving/[teamId]" });

  // How many people the open dates reach, by push or by email. Only the
  // server knows who has a phone or an address; null when it could not say,
  // and the dialog then names no number rather than a guess from the roster.
  let emailReach: number | null = null;
  if (canManageServing) {
    const { data: reach, error: reachError } = await supabase.rpc("serving_team_email_count", {
      _team_id: teamId,
    });
    if (reachError) logError("team email count read failed", reachError, { route: "/g/[groupId]/serving/[teamId]" });
    else emailReach = reach;
  }

  // Pending profiles are household peers who never signed in, not people to
  // put on a team. A null embed is
  // someone the viewer can't be told of.
  let rosterMembers: TeamRosterMember[] = [];
  let rosterCandidates: TeamRosterPerson[] = [];
  let rosterHiddenCount = 0;
  if (canManageRoster && !rosterUnavailable) {
    const person = (p: RosterProfile): TeamRosterPerson => ({
      id: p.id,
      first_name: p.first_name,
      last_name: p.last_name,
      preferred_name: p.preferred_name,
      suffix: p.suffix,
      avatar_url: p.avatar_url,
      family_id: p.family_id,
      relationship: p.relationship,
      has_login: p.has_login,
    });
    const onTeam = new Set<string>();
    for (const row of memberRows) {
      const p = row.profiles;
      if (!p) {
        rosterHiddenCount += 1;
        continue;
      }
      onTeam.add(p.id);
      if (p.role === "pending") continue;
      rosterMembers.push({ ...person(p), is_leader: row.is_leader });
    }
    for (const row of groupRows) {
      const p = row.profiles;
      if (!p || p.role === "pending" || onTeam.has(p.id)) continue;
      rosterCandidates.push(person(p));
    }
    rosterMembers.sort((a, b) =>
      a.is_leader !== b.is_leader ? (a.is_leader ? -1 : 1) : byName(a, b)
    );
    rosterCandidates.sort(byName);

    // Private buckets: exchange stored avatar URLs for signed URLs.
    const signed = await mintSignedUrls(
      [...rosterMembers, ...rosterCandidates].map((p) => p.avatar_url)
    );
    rosterMembers = rosterMembers.map((p, i) => ({ ...p, avatar_url: signed[i] }));
    rosterCandidates = rosterCandidates.map((p, i) => ({
      ...p,
      avatar_url: signed[rosterMembers.length + i],
    }));
  }

  // Everyone else reads the team's people, as the Serving page's card shows them.
  let readOnlyMembers: RosterMember[] = [];
  if (!canManageRoster && !memberError && hiddenPeople) {
    for (const row of memberRows) {
      const p = row.profiles;
      if (!p || p.role === "pending") continue;
      readOnlyMembers.push({
        id: p.id,
        first_name: p.first_name,
        last_name: p.last_name,
        preferred_name: p.preferred_name,
        suffix: p.suffix,
        avatar_url: p.avatar_url,
        is_leader: row.is_leader,
      });
    }
    readOnlyMembers.sort((a, b) =>
      a.is_leader !== b.is_leader ? (a.is_leader ? -1 : 1) : personName(a).localeCompare(personName(b))
    );
    const signed = await mintSignedUrls(readOnlyMembers.map((p) => p.avatar_url));
    readOnlyMembers = readOnlyMembers.map((p, i) => ({ ...p, avatar_url: signed[i] }));
  }

  // Whoever may change the roster may fill the team's dates from it: the same
  // rule serving_signup_assign() holds. Without the roster there is nobody
  // to offer, so the control is not shown.
  const canAssign = canManageRoster && !rosterUnavailable && !!settings?.enabled;

  // A couple is offered together only when both are on the team, the rule findSpouse() holds.
  const spouseOf = spousesOnTeam(rosterMembers);
  const assignable = rosterMembers.map((m) =>
    toAssignable(m, rosterMembers.find((other) => other.id === spouseOf.get(m.id)))
  );

  const zone = await getOrgTimeZone();
  const today = todayIn(zone);

  // The newest note sent with the open dates. The function gives it only to the
  // team's members and the people who can send one, while its dates last.
  let note: TeamNoteView | null | undefined;
  if (settings?.enabled && canSignUp) {
    const { data: noteRows, error: noteError } = await supabase.rpc("serving_team_note", { _team_id: teamId });
    if (noteError) logError("team note read failed", noteError, { route: "/g/[groupId]/serving/[teamId]" });
    const row = (noteRows as TeamNoteRow[] | null)?.[0];
    note = noteError ? null : row ? teamNote(row, zone) : undefined;
  }
  const teamDates = settings
    ? {
        schedule: settings.schedule === "set" ? ("set" as const) : ("rolling" as const),
        window_weeks: settings.window_weeks,
        date_from: settings.date_from,
        date_to: settings.date_to,
      }
    : DEFAULT_TEAM_DATES;
  const dates = teamServiceDates(teamDates, today);

  // One bounded read for the dates shown, however long the block, and one
  // for everything before it.
  const [signupRead, pastSignupRead] = await Promise.all([
    dates.length > 0
      ? fetchAll((from, to) =>
          supabase
            .from("serving_signups")
            .select(SIGNUP_SELECT)
            .eq("team_id", teamId)
            .gte("service_date", dates[0])
            .lte("service_date", dates[dates.length - 1])
            .order("service_date")
            .range(from, to)
        )
      : Promise.resolve({ data: [], error: null }),
    // A team has one signup per date, so the date alone is a unique order.
    fetchAll((from, to) =>
      supabase
        .from("serving_signups")
        .select(SIGNUP_SELECT)
        .eq("team_id", teamId)
        .lt("service_date", dates[0] ?? today)
        .order("service_date", { ascending: false })
        .range(from, to)
    ),
  ]);
  const signups = readList(signupRead, "upcoming serving signups");
  const pastSignupRows = readList(pastSignupRead, "past serving signups");
  const scheduleUnavailable = !signups || !pastSignupRows || !hiddenPeople;

  const toEntry = (s: NonNullable<typeof signups>[number]): ScheduleEntry => {
    const rows = fillProfiles(
      (s.serving_signup_attendees ?? []) as unknown as AttendeeRow<AttendeeProfile>[],
      hidden,
    );
    const attendees = rows
      .map((a) => a.profiles)
      .filter((a): a is AttendeeProfile => a !== null)
      // Whoever tapped Sign up comes first in a couple's name.
      .sort((a, b) => (a.id === s.created_by ? -1 : b.id === s.created_by ? 1 : 0));
    return {
      id: s.id,
      date: s.service_date,
      createdBy: s.created_by ?? "",
      attendeeIds: attendees.map((a) => a.id),
      label: signupDisplayName(attendees),
      ownLabel: ownSignupLabel(attendees, user.id),
      assignedBy: s.assigned_by,
      stays: whoStays(profile, peopleOn(rows)).map((p) => ("first_name" in p ? personName(p) : "Someone")),
    };
  };

  const entries: Record<string, ScheduleEntry> = Object.fromEntries(
    (signups ?? []).map((s) => [s.service_date, toEntry(s)])
  );
  const pastEntries = new Map((pastSignupRows ?? []).map((s) => [s.service_date, toEntry(s)]));

  // Every past date from the earliest signup on, covered or not
  const earliestPast = pastSignupRows?.at(-1)?.service_date ?? null;
  const historyEntries: HistoryEntry[] = earliestPast
    ? pastServiceDates(earliestPast, today).map((date) => ({
        date,
        entry: pastEntries.get(date) ?? null,
      }))
    : [];

  // The spouse option for "Me & Ben", on the service client so a spouse who
  // never signed in (a pending profile) is still found. org_id comes from
  // the caller's own RLS-scoped profile read above.
  const spouseRow = await findSpouse(await createServiceClient(), profile, profile.org_id, teamId);
  const spouse = spouseRow ? { id: spouseRow.id, name: spouseFirstName(spouseRow) } : null;

  const teamSettings = canManageServing && (
    <ServingSettingsDialog
      teamId={teamId}
      settings={
        settings
          ? {
              enabled: settings.enabled ?? false,
              reminder_days: settings.reminder_days ?? [4, 5],
              ...teamDates,
              extra_weeks: settings.extra_weeks ?? 0,
              send_hour: settings.send_hour ?? null,
            }
          : null
      }
      // With Messages off for the church the team's switch has nothing to control.
      chatEnabled={messagesOn ? team.chat_enabled : null}
    />
  );

  const chat = messagesOn && team.chat_enabled && isMember;
  const signingUpOff = !settings?.enabled && canManageServing;
  const hasNotice = signingUpOff || !canSignUp;

  return (
    <PageContainer size="wide" className="@container">
      <PageHeader
        backHref={servingHref}
        backLabel="Back to Serving"
        title={
          <span className="flex items-center gap-3">
            <TeamDot color={team.color} />
            {team.name}
          </span>
        }
        subtitle={
          settings?.enabled && !scheduleUnavailable
            ? openDatesLine(dates, (d) => !entries[d], today)
            : team.description || undefined
        }
      />

      {/* One column in reading order where the page area is narrow. Where it is wide, the note and
          the dates are on the left and the chat, the team's people and its past dates on the right. */}
      <div className="max-w-2xl @4xl:grid @4xl:max-w-none @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @4xl:grid-rows-[auto_1fr] @4xl:items-start @4xl:gap-x-10">
        <div className="@4xl:col-start-1 @4xl:row-start-1">
          {signingUpOff && (
            <div className="mb-8 flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-base text-foreground">
                Signing up is off for this team. Turn it on in Team settings.
              </p>
              {teamSettings}
            </div>
          )}

          {!canSignUp && (
            <p className="text-base text-muted-foreground mb-6">
              Only people on this team can sign up. Ask a leader or the team lead to add you.
            </p>
          )}
        </div>

        {/* The team's chat is its members' only, the same people the server delivers it to. */}
        {chat && (
          <div className="@4xl:col-start-2 @4xl:row-start-1">
            <ChatEntry kind="team" id={teamId} className="mb-6" />
          </div>
        )}

        {/* With nothing above it the dates start level with the chat, not below it. The second row
            takes the height they add, so the team's people stay at the top of their column. */}
        <div className={hasNotice ? "@4xl:col-start-1 @4xl:row-start-2" : "@4xl:col-start-1 @4xl:row-span-2 @4xl:row-start-1"}>
          {scheduleUnavailable ? (
            <ErrorState thing="the schedule" />
          ) : (
            <>
              {settings?.enabled && canManageServing && (
                <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start">
                  <EmailTeamButton
                    teamId={teamId}
                    teamName={team.name}
                    openDates={dates.filter((d) => !entries[d])}
                    today={today}
                    emailReach={emailReach}
                  />
                  {teamSettings}
                </div>
              )}

              {note !== undefined && <TeamNote note={note} today={today} />}

              <ServingSchedule
                teamId={teamId}
                teamName={team.name}
                dates={dates}
                today={today}
                entries={entries}
                userId={user.id}
                spouse={spouse}
                extraWeeks={settings?.extra_weeks ?? 0}
                canSignUp={canSignUp}
                canManage={canManageServing}
                canAssign={canAssign}
                // The people the add-without-account insert policy admits: Manage members or a church
                // admin. A team lead with neither doesn't get it.
                canAddNew={canAssign && (can(group, "members") || profile.role === "admin")}
                groupId={group.id}
                groupName={group.name}
                teamMembers={canAssign ? assignable : undefined}
                groupMembers={canAssign ? rosterCandidates.map((p) => toAssignable(p)) : undefined}
              />
            </>
          )}
        </div>

        <div className="mt-10 @4xl:col-start-2 @4xl:row-start-2 @4xl:mt-0">
          {given !== undefined && given.length > 0 && (
            <p className="text-base text-muted-foreground">
              Members get: {given.map((permission) => PERMISSION_COPY[permission].name).join(", ")}
            </p>
          )}

          {canManageServing && !canManageRoster && givesPermissions !== false && (
            <p className="mt-4 text-base text-muted-foreground">
              {givesPermissions === undefined
                ? "Couldn't check whether this team gives permissions. Reload the page to change who is on this team."
                : "Only a leader changes who is on a team that gives permissions."}
            </p>
          )}

          {managesTeams && !canManageRoster && givesPermissions === false && (
            <p className="text-base text-muted-foreground">
              {prayerTeam === undefined
                ? "Couldn't check which team is the prayer team. Reload the page to change who is on this team."
                : "Only a leader or the team's lead changes who is on the prayer team."}
            </p>
          )}

          {(canManageRoster ? rosterUnavailable : !!memberError || !hiddenPeople) && (
            <ErrorState thing="the team roster" className="mt-10 @4xl:mt-0" />
          )}

          {canManageRoster && !rosterUnavailable && (
            <div className="mt-10 @4xl:mt-0">
              <TeamRoster
                teamId={teamId}
                teamName={team.name}
                groupName={group.name}
                members={rosterMembers}
                candidates={rosterCandidates}
                isPrayerTeam={prayerTeam?.id === teamId}
                givesPermissions={givesPermissions === true}
                hiddenCount={rosterHiddenCount}
              />
            </div>
          )}

          {readOnlyMembers.length > 0 && (
            <section aria-labelledby="team-members-heading" className="mt-10 @4xl:mt-0">
              <h2 id="team-members-heading" className="mb-2 text-2xl font-bold text-brand-primary-text">
                Team members
              </h2>
              <TeamMemberList members={readOnlyMembers} />
            </section>
          )}

          {historyEntries.length > 0 && (
            <ServingHistory entries={historyEntries} today={today} />
          )}
        </div>
      </div>
    </PageContainer>
  );
}
