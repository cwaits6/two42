import { NextResponse } from "next/server";
import { resolveRequestOrgId } from "@/lib/org";
import { removePendingEventPhotos } from "@/lib/storage/delete";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

/**
 * Removes the event photos the member's church has already stopped using, at
 * once instead of at night. The database decides which those are, so any member
 * may call it. The phone app calls it with its bearer token.
 */
export async function POST() {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = await resolveRequestOrgId(await createClient(), { label: "Event photo clean-up" });
  if (!orgId) return NextResponse.json({ error: "Unavailable" }, { status: 503 });

  await removePendingEventPhotos(orgId);
  return NextResponse.json({ ok: true });
}
