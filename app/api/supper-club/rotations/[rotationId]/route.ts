import { NextResponse } from "next/server";
import { emailOutcome } from "@/lib/supperClub/emailOutcome";
import { answerThenFollowUp } from "@/lib/supperClub/followUp";
import { isRotationStatus } from "@/lib/supperClub/labels";
import { type DeletedRotation, notifyRotationDeleted } from "@/lib/supperClub/notify";
import { isUuid } from "@/lib/groups/active";
import { supperClubRefusal, serverError } from "@/lib/supperClub/routeErrors";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

// Both inside maxDuration. The phone app waits 60 seconds for the answer, so it stays above the first.
const ANSWER_BY_MS = 50_000;
const STOP_BY_MS = 57_000;

/** What supper_rotation_delete() returned, or null when it is not in the shape that function builds. */
function deletedRotation(data: unknown): DeletedRotation | null {
  const row = data as { group_id?: unknown; title?: unknown; people?: unknown } | null;
  if (typeof row?.group_id !== "string" || typeof row.title !== "string" || !Array.isArray(row.people)) return null;
  const people = (row.people as { profile_id?: unknown; notice?: unknown }[]).flatMap<DeletedRotation["people"][number]>(({ profile_id, notice }) =>
    typeof profile_id === "string" && (notice === "signed_up" || notice === "supper" || notice === "waiting")
      ? [{ profileId: profile_id, notice }]
      : [],
  );
  return people.length === row.people.length ? { groupId: row.group_id, title: row.title, people } : null;
}

/**
 * Deletes a rotation at any stage, then tells the people it leaves with
 * something off. `?status=` is the stage the leader confirmed: at another one
 * nothing is deleted. Once it is deleted the answer is 200, and says whether
 * everyone heard.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ rotationId: string }> }) {
  const started = Date.now();
  const { rotationId } = await params;
  if (!isUuid(rotationId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = await resolveRequestOrgId(supabase, { label: "Supper club delete rotation" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const status = new URL(request.url).searchParams.get("status") ?? "";
  if (!isRotationStatus(status)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const { data, error } = await supabase.rpc("supper_rotation_delete", { _rotation_id: rotationId, _status: status });
  if (error) {
    const refused = supperClubRefusal(error);
    if (refused) return refused;
    logError("Failed to delete a rotation", error, { route: "/api/supper-club/rotations/[rotationId]" });
    return serverError();
  }

  const deleted = deletedRotation(data);
  if (!deleted) {
    logError("A deleted rotation's people could not be read", undefined, { route: "/api/supper-club/rotations/[rotationId]" });
    return NextResponse.json(emailOutcome(null));
  }
  try {
    const deadline = { answerBy: started + ANSWER_BY_MS, stopBy: started + STOP_BY_MS };
    const result = answerThenFollowUp(await notifyRotationDeleted(orgId, deleted, deadline), (err) =>
      logError("Supper club follow-up failed", err, { route: "/api/supper-club/rotations/[rotationId]", step: "follow_up" }),
    );
    return NextResponse.json(emailOutcome(result));
  } catch (err) {
    logError("Failed to tell people about a deleted rotation", err, { route: "/api/supper-club/rotations/[rotationId]" });
    return NextResponse.json(emailOutcome(null));
  }
}
