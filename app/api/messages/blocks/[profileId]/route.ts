import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";

/** Unblocks a person. Unblocking someone who isn't blocked succeeds. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ profileId: string }> }) {
  const { profileId } = await params;
  if (!isUuid(profileId)) return NextResponse.json({ error: "Invalid person" }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = await resolveRequestOrgId(supabase, { label: "Unblock person" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { error } = await supabase
    .from("blocked_people")
    .delete()
    .eq("org_id", orgId)
    .eq("blocker_id", user.id)
    .eq("blocked_id", profileId);
  if (error) {
    logError("Unblocking a person failed", error, { route: "/api/messages/blocks/[profileId]" });
    return NextResponse.json({ error: "Couldn't unblock that person." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
