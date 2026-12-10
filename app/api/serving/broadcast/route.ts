import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { displayName } from "@/lib/names";
import { resolveEmailBranding } from "@/lib/email/identity";
import { getServingLinkMode } from "@/lib/serving/config";
import { createServingToken } from "@/lib/serving/links";
import { servingUnsubscribe } from "@/lib/serving/unsubscribe";
import { teamServiceDates, todayIn } from "@/lib/serving/dates";
import { orgTimeZoneById } from "@/lib/time/orgZone";
import { zoned } from "@/lib/time/zone";
import { sendServingBroadcastEmail, type ServingBroadcastEmail } from "@/lib/email/serving";
import { greetingName } from "@/supabase/functions/_shared/email-html";
import type { Profile } from "@/lib/types";
import { siteConfig } from "@/lib/config";
import { logError } from "@/lib/log";

/**
 * Leader "Email the team" broadcast: emails every team member the dates
 * that still need someone, each with its own one-tap action link.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const groupId: string | undefined = body?.groupId;
  const message: string | undefined =
    typeof body?.message === "string" ? body.message.trim().slice(0, 1000) : undefined;

  if (!groupId) {
    return NextResponse.json({ error: "Missing groupId" }, { status: 400 });
  }

  // The team row comes first: its group_id is what the leadership read
  // below is keyed on. PGRST116 is .single() finding zero rows — a missing
  // team, handled as "not enabled" like the settings check below.
  const { data: group, error: groupError } = await supabase
    .from("teams")
    .select("id, name, org_id, group_id")
    .eq("id", groupId)
    .single();
  if (groupError && groupError.code !== "PGRST116") {
    logError("Serving broadcast group lookup failed for group", groupError, { route: "/api/serving/broadcast", ids: { group: groupId } });
    return NextResponse.json(
      { error: "Something went wrong — please try again" },
      { status: 500 }
    );
  }
  if (!group) {
    return NextResponse.json(
      { error: "Serving signups are not enabled for this team" },
      { status: 404 }
    );
  }

  const [
    { data: profile, error: profileError },
    { data: teamMembership, error: membershipError },
    { data: managesTeams, error: permissionError },
    { data: settings, error: settingsError },
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix")
      .eq("id", user.id)
      .single(),
    supabase
      .from("team_members")
      .select("is_leader")
      .eq("profile_id", user.id)
      .eq("team_id", groupId)
      .maybeSingle(),
    supabase.rpc("has_group_permission", { _group_id: group.group_id, _permission: "teams" }),
    supabase
      .from("serving_team_settings")
      .select("enabled, schedule, window_weeks, date_from, date_to")
      .eq("team_id", groupId)
      .maybeSingle(),
  ]);

  // A failed read (including an RLS denial) must surface as a 500, not
  // masquerade as "not allowed" (403) or "not enabled" (404) below.
  // PGRST116 is .single() finding zero rows — genuinely missing data, which
  // the existing checks below already handle.
  const lookupError = (
    [
      ["profile", profileError],
      ["membership", membershipError],
      ["permission", permissionError],
      ["settings", settingsError],
    ] as const
  ).find(([, e]) => e && e.code !== "PGRST116");
  if (lookupError) {
    logError("Serving broadcast lookup failed for group", lookupError[1], {
      route: "/api/serving/broadcast",
      step: lookupError[0],
      ids: { group: groupId },
    });
    return NextResponse.json(
      { error: "Something went wrong — please try again" },
      { status: 500 }
    );
  }

  const mayBroadcast = teamMembership?.is_leader === true || managesTeams === true;
  if (!profile || !mayBroadcast) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!settings?.enabled) {
    return NextResponse.json(
      { error: "Serving signups are not enabled for this team" },
      { status: 404 }
    );
  }

  // Open dates are recomputed here — the email must reflect the truth at
  // send time, not what the leader's page showed when it loaded
  const zone = await orgTimeZoneById(supabase, group.org_id);
  const today = todayIn(zone);
  const dates = teamServiceDates(settings, today);
  if (dates.length === 0) {
    return NextResponse.json(
      { error: "This team has no dates to sign up for" },
      { status: 400 }
    );
  }
  const { data: signups, error: signupsError } = await fetchAll((from, to) =>
    supabase
      .from("serving_signups")
      .select("service_date")
      .eq("team_id", groupId)
      .gte("service_date", dates[0])
      .lte("service_date", dates[dates.length - 1])
      .order("service_date")
      .range(from, to)
  );

  // A failed read here would render every date as open and broadcast
  // signup links for dates that are already covered — fail the send instead.
  if (signupsError) {
    logError("Serving broadcast signups lookup failed for group", signupsError, {
      route: "/api/serving/broadcast",
      ids: { group: groupId },
    });
    return NextResponse.json(
      { error: "Something went wrong — please try again" },
      { status: 500 }
    );
  }

  const covered = new Set((signups ?? []).map((s) => s.service_date));
  const openDates = dates.filter((d) => !covered.has(d));

  if (openDates.length === 0) {
    return NextResponse.json(
      { error: "Every upcoming date is covered — nothing to ask for!" },
      { status: 400 }
    );
  }

  const service = await createServiceClient();
  // On the service client so the result is the group's stored choice even
  // when the caller's own RLS view of group_settings is empty; both ids come
  // from the RLS-read team row above.
  const linkMode = await getServingLinkMode(service, group.org_id, group.group_id);
  // Resolved once per broadcast, not per member: an org-level fact anchored
  // on the RLS-checked group row, and a service-role read.
  const branding = await resolveEmailBranding(group.org_id);
  const baseUrl = siteConfig.url;

  // org_id filter is required: the recipient list is the email fan-out
  // surface, so an unscoped service-role read here mails another org's members.
  const { data: memberRows, error: memberRowsError } = await fetchAll((from, to) =>
    service
      .from("team_members")
      .select(
        "profiles(id, first_name, last_name, preferred_name, suffix, email, role, email_announcements, has_login)"
      )
      .eq("team_id", groupId)
      .eq("org_id", group.org_id)
      .order("profile_id")
      .range(from, to)
  );

  // A failed read here would silently report the team as having no emails on
  // file — fail the send instead of blaming the team's data.
  if (memberRowsError) {
    logError("Serving broadcast recipient lookup failed for group", memberRowsError, {
      route: "/api/serving/broadcast",
      ids: { group: groupId, org: group.org_id },
    });
    return NextResponse.json(
      { error: "Something went wrong — please try again" },
      { status: 500 }
    );
  }

  const members = (memberRows ?? [])
    .map(
      (r) =>
        r.profiles as unknown as (Pick<
          Profile,
          "id" | "first_name" | "last_name" | "preferred_name" | "suffix" | "email" | "role" | "email_announcements"
        > & { has_login: boolean | null }) | null
    )
    .filter(
      (p): p is NonNullable<typeof p> =>
        !!p?.email && p.role !== "pending" && p.email_announcements !== false
    );

  if (members.length === 0) {
    return NextResponse.json(
      { error: "No team members with email addresses to send to" },
      { status: 400 }
    );
  }

  const fromName = displayName(profile);
  const scheduleUrl = `${baseUrl}/g/${group.group_id}/serving/${groupId}`;
  // A date that has passed needs no one, so an email kept for after the
  // quota resets lapses at the end of the last one, church time.
  const lastDate = [...openDates].sort()[openDates.length - 1];
  const expiresAt = zoned(lastDate, zone).endOf("day").toJSDate();
  let sent = 0;
  let queued = 0;
  let unsent = 0;
  for (const member of members) {
    const dates = openDates.map((date) => ({
      date,
      url:
        linkMode === "signed"
          ? `${baseUrl}/serving/go?token=${createServingToken({
              a: "signup",
              g: groupId,
              d: date,
              p: member.id,
            })}`
          : scheduleUrl,
    }));

    const email: ServingBroadcastEmail = {
      to: member.email!,
      name: greetingName(member.preferred_name, member.first_name),
      teamName: group.name,
      fromName,
      message,
      openDates: dates,
      scheduleUrl,
      branding,
    };
    try {
      email.unsubscribe = await servingUnsubscribe(member, group.org_id);
      if (await sendServingBroadcastEmail(email, { profileId: member.id, expiresAt })) queued++;
      else sent++;
    } catch (err) {
      unsent++;
      logError("Serving broadcast failed for member", err, { route: "/api/serving/broadcast", ids: { member: member.id } });
    }
  }

  const { error: recordError } = await supabase.from("serving_broadcasts").insert({
    team_id: groupId,
    sent_by: user.id,
    subject: `${group.name}: dates that still need someone`,
    open_dates: openDates,
    recipient_count: sent,
  });
  if (recordError) {
    logError("Failed to log serving broadcast", recordError, { route: "/api/serving/broadcast" });
  }

  return NextResponse.json({ sent, queued, ...(unsent > 0 ? { unsent } : {}), openDates });
}
