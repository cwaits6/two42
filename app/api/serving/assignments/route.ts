import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { withAddresses } from "@/lib/serving/addresses";
import { personName } from "@/lib/serving/display";
import { notifyAssigned, type NamedProfile } from "@/lib/serving/server";
import { logError } from "@/lib/log";

const NAME_COLUMNS = "id, first_name, last_name, preferred_name, suffix";

type RequestClient = Awaited<ReturnType<typeof createClient>>;

// A function, not a constant: a Response body can be sent only once.
const failed = () =>
  NextResponse.json({ error: "Something went wrong — please try again" }, { status: 500 });

/** The answer for each refusal the two functions raise; null for anything else. */
function refusal(code: string | undefined): NextResponse | null {
  switch (code) {
    case "SV001":
      return NextResponse.json({ error: "Someone is already on that date." }, { status: 409 });
    case "SV002":
      return NextResponse.json({ error: "That person can't be put on this date." }, { status: 400 });
    case "SV003":
      return NextResponse.json({ error: "Serving signups are not enabled for this team" }, { status: 404 });
    case "SV004":
      return NextResponse.json(
        { error: "Only a leader or the team lead can put someone on a date, and only people on the team." },
        { status: 403 }
      );
    case "SV005":
      return NextResponse.json(
        { error: "They signed up themselves, so the date is theirs to change." },
        { status: 403 }
      );
    case "SV006":
      return NextResponse.json({ error: "That date is not one of the team's dates" }, { status: 400 });
  }
  return null;
}

/**
 * Emails the person a leader just put on a date. Runs after the date is
 * filled, so nothing here changes the response: a read that fails is logged
 * and the email is skipped. `orgId` is the org the definer function returned
 * or the signup row read under RLS carried.
 */
async function tellAssigned(
  supabase: RequestClient,
  opts: {
    orgId: string;
    teamId: string;
    signupId: string;
    serviceDate: string;
    profileId: string;
    actorId: string;
  }
): Promise<void> {
  try {
    const [{ data: team, error: teamError }, { data: people, error: peopleError }] = await Promise.all([
      supabase.from("teams").select("id, name, group_id").eq("id", opts.teamId).maybeSingle(),
      supabase.from("profiles").select(NAME_COLUMNS).in("id", [opts.profileId, opts.actorId]),
    ]);
    if (teamError || peopleError || !team) {
      logError("Serving assigned email skipped: lookup failed", teamError ?? peopleError, {
        route: "/api/serving/assignments",
        ids: { team: opts.teamId },
      });
      return;
    }
    const named = (people ?? []) as NamedProfile[];
    const person = named.find((p) => p.id === opts.profileId);
    if (!person) return;
    const actor = named.find((p) => p.id === opts.actorId);
    const [recipient] = await withAddresses([person], opts.orgId);
    await notifyAssigned(supabase, {
      signupId: opts.signupId,
      orgId: opts.orgId,
      groupId: team.group_id,
      teamId: opts.teamId,
      teamName: team.name,
      serviceDate: opts.serviceDate,
      assignedByName: actor ? personName(actor) : null,
      recipient,
    });
  } catch (err) {
    logError("Serving assigned email failed", err, { route: "/api/serving/assignments" });
  }
}

/** A leader or team lead puts one of the team's members on an open date. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const teamId: unknown = body?.teamId;
  const serviceDate: unknown = body?.serviceDate;
  const profileId: unknown = body?.profileId;
  if (typeof teamId !== "string" || typeof serviceDate !== "string" || typeof profileId !== "string"
      || !teamId || !serviceDate || !profileId) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  // The function is the whole permission: it takes the org from the team
  // row, checks the caller may fill the team's dates and that the person is
  // on the team, and raises rather than writing anything on a refusal.
  const { data: rpc, error: rpcError } = await supabase
    .rpc("serving_signup_assign", {
      _team_id: teamId,
      _service_date: serviceDate,
      _attendee_ids: [profileId],
    })
    .single<{ signup_id: string; signup_org_id: string }>();
  if (rpcError || !rpc) {
    // SV001 is an ordinary race: someone took the date first.
    if (rpcError?.code !== "SV001") {
      logError("Serving assign rpc failed", rpcError, { route: "/api/serving/assignments", ids: { team: teamId, user: user.id } });
    }
    return refusal(rpcError?.code) ?? failed();
  }

  // A leader who put themselves on the date needs no email about it.
  if (profileId !== user.id) {
    await tellAssigned(supabase, {
      orgId: rpc.signup_org_id,
      teamId,
      signupId: rpc.signup_id,
      serviceDate,
      profileId,
      actorId: user.id,
    });
  }

  return NextResponse.json({ signup: { id: rpc.signup_id } });
}

/** Changes who is on a date a leader or team lead filled. */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const signupId: unknown = body?.signupId;
  const profileId: unknown = body?.profileId;
  if (typeof signupId !== "string" || typeof profileId !== "string" || !signupId || !profileId) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  // Read before the change: who was on the date decides who is told, and the
  // row's org scopes the address read.
  const { data: signup, error: signupError } = await supabase
    .from("serving_signups")
    .select("id, org_id, team_id, service_date, serving_signup_attendees(profile_id)")
    .eq("id", signupId)
    .maybeSingle();
  if (signupError) {
    logError("Serving reassign lookup failed", signupError, { route: "/api/serving/assignments", ids: { signup: signupId } });
    return failed();
  }
  if (!signup) {
    return NextResponse.json({ error: "Signup not found" }, { status: 404 });
  }

  const { data: rpc, error: rpcError } = await supabase
    .rpc("serving_signup_reassign", { _signup_id: signupId, _attendee_ids: [profileId] })
    .single<{ added: number; removed: number }>();
  if (rpcError || !rpc) {
    logError("Serving reassign rpc failed", rpcError, { route: "/api/serving/assignments", ids: { signup: signupId, user: user.id } });
    return refusal(rpcError?.code) ?? failed();
  }

  const before = new Set(
    ((signup.serving_signup_attendees ?? []) as { profile_id: string }[]).map((a) => a.profile_id)
  );
  if (!before.has(profileId) && profileId !== user.id) {
    await tellAssigned(supabase, {
      orgId: signup.org_id,
      teamId: signup.team_id,
      signupId: signup.id,
      serviceDate: signup.service_date,
      profileId,
      actorId: user.id,
    });
  }

  return NextResponse.json(rpc);
}
