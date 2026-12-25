import { NextResponse } from "next/server";
import { emailOutcome } from "@/lib/supperClub/emailOutcome";
import { answerThenFollowUp } from "@/lib/supperClub/followUp";
import { notifySuppersMoved } from "@/lib/supperClub/notify";
import { isUuid } from "@/lib/groups/active";
import { DATE_HAPPENED, supperClubRefusal, instantFrom, serverError } from "@/lib/supperClub/routeErrors";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

/**
 * Moves one of the rotation's dates, which moves each table's supper on it
 * that its host has not moved separately. Leaders only, by row security.
 */
export async function POST(request: Request, { params }: { params: Promise<{ dateId: string }> }) {
  const { dateId } = await params;
  if (!isUuid(dateId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const startsAt = instantFrom(await request.json().catch(() => null));
  if (!startsAt) return NextResponse.json({ error: "Choose a date and time." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = await resolveRequestOrgId(supabase, { label: "Supper club move date" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const readSuppers = () => supabase.from("suppers").select("id, starts_at").eq("rotation_date_id", dateId);
  const { data: before, error: beforeError } = await readSuppers();
  if (beforeError) {
    const refused = supperClubRefusal(beforeError);
    if (refused) return refused;
    logError("Failed to read a date's suppers", beforeError, { route: "/api/supper-club/rotation-dates/[dateId]/move" });
    return serverError();
  }

  const { data: updated, error } = await supabase
    .from("supper_rotation_dates")
    .update({ starts_at: startsAt })
    .eq("id", dateId)
    .select("id");
  if (error) {
    // The date carries its suppers, and one of them refused the move.
    if (error.code === "SC005") return NextResponse.json({ error: DATE_HAPPENED }, { status: 400 });
    const refused = supperClubRefusal(error);
    if (refused) return refused;
    logError("Failed to move a rotation date", error, { route: "/api/supper-club/rotation-dates/[dateId]/move" });
    return serverError();
  }
  if (!updated?.length) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data: after, error: afterError } = await readSuppers();
  if (afterError) {
    logError("Failed to read a moved date's suppers", afterError, { route: "/api/supper-club/rotation-dates/[dateId]/move" });
    return NextResponse.json(emailOutcome(null));
  }
  const was = new Map((before ?? []).map((d) => [d.id, d.starts_at]));
  const moves = (after ?? [])
    .filter((d) => was.has(d.id) && was.get(d.id) !== d.starts_at)
    .map((d) => ({ supperId: d.id, oldStartsAt: was.get(d.id) as string }));
  try {
    return NextResponse.json(emailOutcome(answerThenFollowUp(await notifySuppersMoved(orgId, moves, user.id), (err) =>
      logError("Supper club follow-up failed", err, { route: "/api/supper-club/rotation-dates/[dateId]/move", step: "follow-up" }),
    )));
  } catch (err) {
    logError("Failed to tell the tables about moved suppers", err, { route: "/api/supper-club/rotation-dates/[dateId]/move" });
    return NextResponse.json(emailOutcome(null));
  }
}
