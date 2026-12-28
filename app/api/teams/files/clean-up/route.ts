import { NextResponse } from "next/server";
import { resolveRequestOrgId } from "@/lib/org";
import { removePendingTeamFiles } from "@/lib/storage/delete";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

/**
 * Removes the PDFs that the teams of the member's church have already deleted,
 * at once instead of at night. The database decides which those are, so any
 * member may call it. The phone app calls it with its bearer token.
 */
export async function POST() {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = await resolveRequestOrgId(await createClient(), { label: "Team file clean-up" });
  if (!orgId) return NextResponse.json({ error: "Unavailable" }, { status: 503 });

  await removePendingTeamFiles(orgId);
  return NextResponse.json({ ok: true });
}
