import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fillPeople, hiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { withAddresses } from "@/lib/serving/addresses";
import { attendeeIdsFrom, isCoupleOnTeam, newlyAssigned } from "@/lib/serving/assign";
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
      return NextResponse.json({ error: "That date has passed or isn't one of the team's dates." }, { status: 400 });
  }
  return null;
}

/**
 * Two people share a date only as a couple on the team. The pair is checked
 * here from the roster, in the org the team or signup row carried, because
 * the functions check each person and not how the two are related.
 */
async function pairRefusal(
  supabase: RequestClient,
  opts: { orgId: string; teamId: string; ids: string[] }
): Promise<NextResponse | null> {
  if (opts.ids.length < 2) return null;
  const couple = await isCoupleOnTeam(supabase, opts);
  if (couple === null) return failed();
  return couple
    ? null
    : NextResponse.json({ error: "Those two can't be put on a date together." }, { status: 400 });
}

/**
 * Emails each person a leader just put on a date. Runs after the date is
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
    profileIds: string[];
    actorId: string;
  }
): Promise<void> {
  if (opts.profileIds.length === 0) return;
  try {
    const wanted = [...opts.profileIds, opts.actorId];
    const [{ data: team, error: teamError }, { data: people, error: peopleError }, hiddenPeople] = await Promise.all([
      supabase.from("teams").select("id, name, group_id").eq("id", opts.teamId).maybeSingle(),
      supabase.from("profiles").select(NAME_COLUMNS).in("id", wanted),
      readHiddenPeople(),
    ]);
    if (teamError || peopleError || !team) {
      logError("Serving assigned email skipped: lookup failed", teamError ?? peopleError, {
        route: "/api/serving/assignments",
        ids: { team: opts.teamId },
      });
      return;
    }
    const named = fillPeople((people ?? []) as NamedProfile[], wanted, hiddenById(hiddenPeople ?? []));
    const assigned = opts.profileIds
      .map((id) => named.find((p) => p.id === id))
      .filter((p): p is NamedProfile => p !== undefined);
    if (assigned.length === 0) return;
    const actor = named.find((p) => p.id === opts.actorId);
    const recipients = await withAddresses(assigned, opts.orgId);
    // One at a time, each on its own: one person's failed email never costs the other theirs.
    for (const recipient of recipients) {
      try {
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
  } catch (err) {
    logError("Serving assigned email failed", err, { route: "/api/serving/assignments" });
  }
}

/** A leader or team lead puts one of the team's members, or a couple on it, on an open date. */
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
  const profileIds = attendeeIdsFrom(body);
  if (typeof teamId !== "string" || typeof serviceDate !== "string" || !teamId || !serviceDate || !profileIds) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  if (profileIds.length > 1) {
    const { data: team, error: teamError } = await supabase
      .from("teams")
      .select("org_id")
      .eq("id", teamId)
      .maybeSingle();
    if (teamError) {
      logError("Serving assign team lookup failed", teamError, { route: "/api/serving/assignments", ids: { team: teamId } });
      return failed();
    }
    // A team the caller cannot read gets the answer the function gives for one outside their org.
    if (!team) return refusal("SV002")!;
    const refused = await pairRefusal(supabase, { orgId: team.org_id, teamId, ids: profileIds });
    if (refused) return refused;
  }

  // The function is the whole permission: it takes the org from the team
  // row, checks the caller may fill the team's dates and that the person is
  // on the team, and raises rather than writing anything on a refusal.
  const { data: rpc, error: rpcError } = await supabase
    .rpc("serving_signup_assign", {
      _team_id: teamId,
      _service_date: serviceDate,
      _attendee_ids: profileIds,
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
  await tellAssigned(supabase, {
    orgId: rpc.signup_org_id,
    teamId,
    signupId: rpc.signup_id,
    serviceDate,
    profileIds: newlyAssigned(profileIds, [], user.id),
    actorId: user.id,
  });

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
  const profileIds = attendeeIdsFrom(body);
  if (typeof signupId !== "string" || !signupId || !profileIds) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  // The row's org scopes the couple check and the address read.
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

  const refused = await pairRefusal(supabase, { orgId: signup.org_id, teamId: signup.team_id, ids: profileIds });
  if (refused) return refused;

  const { data: rpc, error: rpcError } = await supabase
    .rpc("serving_signup_reassign", { _signup_id: signupId, _attendee_ids: profileIds })
    .single<{ added: number; removed: number }>();
  if (rpcError || !rpc) {
    logError("Serving reassign rpc failed", rpcError, { route: "/api/serving/assignments", ids: { signup: signupId, user: user.id } });
    return refusal(rpcError?.code) ?? failed();
  }

  // The function's count is what was committed under its row lock; a read
  // taken before it can be stale by the time it runs.
  if (rpc.added > 0) {
    const before = (signup.serving_signup_attendees ?? []).map((a) => a.profile_id);
    await tellAssigned(supabase, {
      orgId: signup.org_id,
      teamId: signup.team_id,
      signupId: signup.id,
      serviceDate: signup.service_date,
      profileIds: newlyAssigned(profileIds, before, user.id, rpc.added),
      actorId: user.id,
    });
  }

  return NextResponse.json(rpc);
}
