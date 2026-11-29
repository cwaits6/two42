import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { bookDates, sendBookingConfirmations } from "@/lib/serving/booking";
import { SIGNUP_SETTINGS_SELECT, isUpcomingServiceDate, teamServiceDates, todayIn } from "@/lib/serving/dates";
import { signupDisplayName } from "@/lib/serving/display";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import {
  isCoupleMember,
  notifyLeadersOfCancel,
  type NamedProfile,
} from "@/lib/serving/server";
import { logError } from "@/lib/log";

// A function, not a constant: a Response body can be sent only once.
const failed = () =>
  NextResponse.json({ error: "Something went wrong — please try again" }, { status: 500 });

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string"))] : [];
}

/**
 * Adds each person's address for a confirmation. The request client does not
 * read profiles.email, and a spouse may hide theirs from the directory, so
 * this is a service-role read. `orgId` comes from the RLS-read team or signup row. A
 * failed read leaves the addresses out, which skips the confirmation and
 * keeps the booking.
 */
async function withAddresses<T extends NamedProfile>(
  people: T[],
  orgId: string
): Promise<Array<T & { email: string | null }>> {
  const emailById = new Map<string, string | null>();
  try {
    const service = await createServiceClient();
    const { data, error } = await service
      .from("profiles")
      .select("id, email")
      .eq("org_id", orgId)
      .in("id", people.map((p) => p.id));
    if (error) logError("Serving confirmation address read failed", error, { route: "/api/serving/signups" });
    for (const row of data ?? []) emailById.set(row.id, row.email);
  } catch {
    logError("Serving confirmation address read failed: no service client", undefined, { route: "/api/serving/signups" });
  }
  return people.map((p) => ({ ...p, email: emailById.get(p.id) ?? null }));
}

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
  const serviceDate: string | undefined = body?.serviceDate;
  const attendeeIds = stringList(body?.attendeeProfileIds);
  const extraDates = stringList(body?.extraDates);

  if (!groupId || !serviceDate || attendeeIds.length === 0) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  const today = todayIn(await getOrgTimeZone());
  if (![serviceDate, ...extraDates].every((d) => isUpcomingServiceDate(d, today))) {
    return NextResponse.json(
      { error: "Signups are for upcoming service dates only" },
      { status: 400 }
    );
  }

  // Team must exist and have serving signups enabled
  const [
    { data: group, error: groupError },
    { data: settings, error: settingsError },
    { data: profile, error: profileError },
  ] = await Promise.all([
    supabase
      .from("teams")
      .select("id, name, org_id, group_id")
      .eq("id", groupId)
      .single(),
    supabase
      .from("serving_team_settings")
      .select(SIGNUP_SETTINGS_SELECT)
      .eq("team_id", groupId)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix, family_id, relationship")
      .eq("id", user.id)
      .single(),
  ]);

  // A failed read (including an RLS denial) must surface as a 500, not
  // masquerade as "not enabled" (404) below. PGRST116 is .single() finding
  // zero rows — genuinely missing data, which the existing check handles.
  const lookupError = (
    [
      ["group", groupError],
      ["settings", settingsError],
      ["profile", profileError],
    ] as const
  ).find(([, e]) => e && e.code !== "PGRST116");
  if (lookupError) {
    logError("Serving signup lookup failed for group", lookupError[1], {
      route: "/api/serving/signups",
      step: lookupError[0],
      ids: { group: groupId },
    });
    return failed();
  }

  if (!group || !settings?.enabled || !profile) {
    return NextResponse.json(
      { error: "Serving signups are not enabled for this team" },
      { status: 404 }
    );
  }

  // The team's dates are the boundary for every date in the request, the
  // chosen one and the following weeks alike; the screens only ever offer
  // dates inside them, so a date outside is a crafted request.
  const teamDates = new Set(teamServiceDates(settings, today));
  if (![serviceDate, ...extraDates].every((d) => teamDates.has(d))) {
    return NextResponse.json({ error: "That date is not one of the team's dates" }, { status: 400 });
  }
  if (extraDates.length > settings.extra_weeks || extraDates.some((d) => d <= serviceDate)) {
    return NextResponse.json({ error: "The team does not ask for those weeks" }, { status: 400 });
  }

  // Attendees are the signer and optionally their spouse: both must be the
  // primary or spouse of the same household.
  const { data: attendees } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, preferred_name, suffix, family_id, relationship")
    .in("id", attendeeIds);

  if (!attendees || attendees.length !== attendeeIds.length) {
    return NextResponse.json({ error: "Unknown attendee" }, { status: 400 });
  }
  for (const a of attendees) {
    const isSelf = a.id === user.id;
    const isSpouse =
      isCoupleMember(profile) && isCoupleMember(a) && a.family_id === profile.family_id;
    if (!isSelf && !isSpouse) {
      return NextResponse.json(
        { error: "Attendees must be you or your spouse" },
        { status: 400 }
      );
    }
  }

  // One RPC per date, one transaction each: the signup row and its attendee
  // rows commit together or not at all. The function re-derives org_id from
  // the group row and re-checks authorization itself — SECURITY DEFINER
  // bypasses RLS, so its body is the tenant boundary. `.single()` because
  // `returns table` surfaces through PostgREST as an array; the explicit row
  // type is needed because the server clients are created without a
  // <Database> generic, so `.single()` would otherwise infer `unknown`.
  const outcome = await bookDates([serviceDate, ...extraDates], async (date) => {
    const { data: rpc, error: rpcError } = await supabase
      .rpc("serving_signup_create", {
        _group_id: groupId,
        _service_date: date,
        _attendee_ids: attendeeIds,
      })
      .single<{ signup_id: string; signup_org_id: string; created: boolean }>();
    if (rpcError || !rpc) {
      // SV001 is an ordinary race — the expected outcome of two members
      // tapping the same Sunday. Everything else means the app-layer checks
      // above and the RPC's own checks disagreed, or the request org failed
      // to resolve: anomalies that must not reach the member with no operator
      // signal (CLAUDE.md's app_request_org_id fail-closed rule requires the
      // NULL case be logged).
      if (rpcError?.code !== "SV001") {
        logError("Serving signup rpc failed for group", rpcError, {
          route: "/api/serving/signups",
          ids: { group: groupId, user: user.id },
        });
      }
      return { code: rpcError?.code ?? "failed" };
    }
    return { signupId: rpc.signup_id, created: rpc.created };
  });

  if ("code" in outcome) {
    switch (outcome.code) {
      case "SV001":
        return NextResponse.json(
          { error: "Someone just signed up for that date — thank you anyway!" },
          { status: 409 }
        );
      case "SV002":
        return NextResponse.json({ error: "Unknown attendee" }, { status: 400 });
      case "SV003":
        return NextResponse.json(
          { error: "Serving signups are not enabled for this team" },
          { status: 404 }
        );
      case "SV004":
        return NextResponse.json(
          { error: "You're not on this team" },
          { status: 403 }
        );
      case "SV006":
        return NextResponse.json({ error: "That date is not one of the team's dates" }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to sign up" }, { status: 500 });
  }

  await sendBookingConfirmations(supabase, {
    orgId: group.org_id,
    groupId: group.group_id,
    teamId: groupId,
    teamName: group.name,
    booked: outcome.booked,
    attendees: await withAddresses(attendees, group.org_id),
  });

  return NextResponse.json({ signup: { id: outcome.booked[0].signupId }, ...outcome });
}

/** Switches a date between a couple, one of them, or the other. */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const signupId: string | undefined = body?.signupId;
  const attendeeIds = stringList(body?.attendeeProfileIds);
  if (!signupId || attendeeIds.length === 0) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  const { data: signup, error: signupError } = await supabase
    .from("serving_signups")
    .select("id, org_id, team_id, service_date, teams(name, group_id), serving_signup_attendees(profile_id)")
    .eq("id", signupId)
    .maybeSingle();
  if (signupError) {
    logError("Serving change lookup failed", signupError, { route: "/api/serving/signups", ids: { signup: signupId } });
    return failed();
  }
  if (!signup) {
    return NextResponse.json({ error: "Signup not found" }, { status: 404 });
  }

  // The function re-checks who may change the date and whom they may add,
  // and raises rather than writing anything on a refusal.
  const { data: rpc, error: rpcError } = await supabase
    .rpc("serving_signup_change", { _signup_id: signupId, _attendee_ids: attendeeIds })
    .single<{ added: number; removed: number }>();
  if (rpcError || !rpc) {
    if (rpcError?.code !== "SV005") {
      logError("Serving change rpc failed", rpcError, { route: "/api/serving/signups", ids: { signup: signupId, user: user.id } });
    }
    switch (rpcError?.code) {
      case "SV005":
        return NextResponse.json({ error: "You're not on this date" }, { status: 403 });
      case "SV002":
        return NextResponse.json({ error: "Attendees must be you or your spouse" }, { status: 400 });
      case "SV004":
        return NextResponse.json({ error: "Your spouse is not on this team" }, { status: 403 });
    }
    return NextResponse.json({ error: "Failed to change who's serving" }, { status: 500 });
  }

  // Whoever was just put on the date gets the confirmation and the calendar
  // invite, the same as at a sign-up, naming everyone now on the date.
  const before = new Set((signup.serving_signup_attendees ?? []).map((a) => a.profile_id));
  const team = signup.teams as unknown as { name: string; group_id: string } | null;
  const { data: people } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, preferred_name, suffix")
    .in("id", attendeeIds);
  if (team) {
    const named = (people ?? []) as NamedProfile[];
    const added = await withAddresses(named.filter((p) => !before.has(p.id)), signup.org_id);
    const addressById = new Map(added.map((a) => [a.id, a.email]));
    const attendees = named.map((p) => ({ ...p, email: addressById.get(p.id) ?? null }));
    await sendBookingConfirmations(supabase, {
      orgId: signup.org_id,
      groupId: team.group_id,
      teamId: signup.team_id,
      teamName: team.name,
      booked: [{ date: signup.service_date, signupId: signup.id, created: true }],
      attendees,
      recipients: attendees.filter((a) => !before.has(a.id)),
    });
  }

  return NextResponse.json(rpc);
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const signupId: string | undefined = body?.signupId;
  if (!signupId) {
    return NextResponse.json({ error: "Missing signupId" }, { status: 400 });
  }

  // Capture details before deleting so leaders can be told who freed the slot
  const { data: signup, error: signupError } = await supabase
    .from("serving_signups")
    .select(
      "id, org_id, team_id, service_date, created_by, teams(name, group_id), serving_signup_attendees(profiles(id, first_name, last_name, preferred_name, suffix))"
    )
    .eq("id", signupId)
    .maybeSingle();

  // A failed read must surface as a 500, not masquerade as "Signup not
  // found" — the signup may still exist and the member would believe it
  // was cancelled.
  if (signupError) {
    logError("Serving signup lookup failed", signupError, { route: "/api/serving/signups", ids: { signup: signupId } });
    return failed();
  }
  if (!signup) {
    return NextResponse.json({ error: "Signup not found" }, { status: 404 });
  }

  // RLS allows deletes only by whoever signed up, anyone listed on the date, the
  // team's lead, or anyone who manages the group's teams — an empty result means the caller is
  // none of those. The delete cancels the date for everyone on it.
  const { data: deleted, error } = await supabase
    .from("serving_signups")
    .delete()
    .eq("id", signupId)
    .select();

  if (error) {
    logError("Serving signup delete failed", error, { route: "/api/serving/signups" });
    return NextResponse.json({ error: "Failed to cancel" }, { status: 500 });
  }
  if (!deleted || deleted.length === 0) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The leader notice links into the team's group page, so without the
  // team embed there is no page to point at.
  const team = signup.teams as unknown as { name: string; group_id: string } | null;
  if (!team) {
    logError("Serving cancel notice skipped — no team for signup", undefined, { route: "/api/serving/signups", ids: { signup: signupId } });
    return NextResponse.json({ success: true });
  }

  try {
    const service = await createServiceClient();
    const attendeeProfiles = (signup.serving_signup_attendees ?? [])
      .map((a: { profiles: unknown }) => a.profiles)
      .filter(Boolean) as NamedProfile[];

    // The deleted signup's own org_id scopes the notification lookups — it is
    // the row this route just authorised via the RLS-checked delete above.
    await notifyLeadersOfCancel(service, {
      groupId: team.group_id,
      teamId: signup.team_id,
      orgId: signup.org_id,
      teamName: team.name,
      serviceDates: [signup.service_date],
      memberLabel: signupDisplayName(attendeeProfiles),
      excludeProfileId: user.id,
    });
  } catch (err) {
    logError("Serving cancel notice failed", err, { route: "/api/serving/signups" });
  }

  return NextResponse.json({ success: true });
}
