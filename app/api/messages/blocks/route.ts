import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient } from "@/lib/supabase/server";

async function signedIn() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? { supabase, user } : null;
}

/** Who the caller has blocked. Row security shows a person only the blocks they made. */
export async function GET() {
  const session = await signedIn();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { supabase, user } = session;
  const orgId = await resolveRequestOrgId(supabase, { label: "Blocked people" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("blocked_people")
    .select("blocked_id, created_at")
    .eq("org_id", orgId)
    .eq("blocker_id", user.id)
    .order("created_at", { ascending: false });
  if (error) {
    logError("Reading blocked people failed", error, { route: "/api/messages/blocks" });
    return NextResponse.json({ error: "Couldn't load the people you blocked." }, { status: 500 });
  }
  return NextResponse.json({
    blocked: (data ?? []).map((row) => ({ profileId: row.blocked_id, blockedAt: row.created_at })),
  });
}

/**
 * Blocks a person: neither can then start a direct message with the other,
 * add the other to a chat, or post in their direct message. Blocking someone
 * already blocked succeeds.
 */
export async function POST(request: Request) {
  const session = await signedIn();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { supabase, user } = session;

  const body = await request.json().catch(() => null);
  const profileId = typeof body?.profileId === "string" ? body.profileId.toLowerCase() : null;
  if (!profileId || !isUuid(profileId) || profileId === user.id) {
    return NextResponse.json({ error: "Invalid person" }, { status: 400 });
  }

  // org_id is left to its default, the caller's own org: the composite
  // foreign key then refuses a person from another church.
  const { error } = await supabase
    .from("blocked_people")
    .insert({ blocker_id: user.id, blocked_id: profileId });
  if (error && error.code !== "23505") {
    if (error.code === "23503") return NextResponse.json({ error: "Not found" }, { status: 404 });
    logError("Blocking a person failed", error, { route: "/api/messages/blocks" });
    return NextResponse.json({ error: "Couldn't block that person." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
