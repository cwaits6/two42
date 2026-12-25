import { NextResponse } from "next/server";
import { emailOutcome } from "@/lib/supperClub/emailOutcome";
import { answerThenFollowUp } from "@/lib/supperClub/followUp";
import { notifyTablesPublished } from "@/lib/supperClub/notify";
import { isUuid } from "@/lib/groups/active";
import { supperClubRefusal, serverError } from "@/lib/supperClub/routeErrors";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";

export const maxDuration = 60;

/**
 * Publishes the rotation's saved draft, then tells each person whose tables
 * changed. A body naming the `draft` the leader confirmed publishes only when
 * the saved draft is still that one; a request with no body publishes the
 * saved draft as it is, as builds of the app before that check do.
 */
export async function POST(request: Request, { params }: { params: Promise<{ rotationId: string }> }) {
  const { rotationId } = await params;
  if (!isUuid(rotationId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = await resolveRequestOrgId(supabase, { label: "Supper club publish" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Only an empty body takes the unchecked path; a body that fails to parse must not publish unconfirmed tables.
  const text = await request.text().catch(() => null);
  if (text === null) return NextResponse.json({ error: "Check the tables and try again." }, { status: 400 });
  const named = text.trim() !== "";
  let draft: unknown = undefined;
  if (named) {
    try {
      const body: unknown = JSON.parse(text);
      if (body !== null && typeof body === "object" && "draft" in body) draft = (body as { draft: unknown }).draft;
    } catch {
      return NextResponse.json({ error: "Check the tables and try again." }, { status: 400 });
    }
  }
  if (named && (draft === null || typeof draft !== "object" || Array.isArray(draft))) {
    return NextResponse.json({ error: "Check the tables and try again." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc(
    "supper_tables_publish",
    named ? { _rotation_id: rotationId, _draft: draft as Json } : { _rotation_id: rotationId }
  );
  if (error) {
    const refused = supperClubRefusal(error);
    if (refused) return refused;
    logError("Failed to publish Supper club tables", error, { route: "/api/supper-club/rotations/[rotationId]/publish" });
    return serverError();
  }

  const changed = ((data ?? []) as { profile_id: string }[]).map((row) => row.profile_id);
  try {
    const result = answerThenFollowUp(await notifyTablesPublished(orgId, rotationId, changed), (err) =>
      logError("Supper club follow-up failed", err, { route: "/api/supper-club/rotations/[rotationId]/publish", step: "follow-up" }),
    );
    return NextResponse.json({ changed: changed.length, ...emailOutcome(result) });
  } catch (err) {
    logError("Failed to tell people about published Supper club tables", err, { route: "/api/supper-club/rotations/[rotationId]/publish" });
    return NextResponse.json({ changed: changed.length, ...emailOutcome(null) });
  }
}
