import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { isMemberRole } from "@/lib/roles";
import { householdUpdates } from "./householdUpdates";
import { logError } from "@/lib/log";
import { HOUSEHOLD_CHANGED } from "@/lib/household";

// Raised by the family_units_phone_owner_guard trigger, the server's own refusal.
const PHONE_OWNER_REFUSED = "HP001";

async function getHouseholdContext(supabase: Awaited<ReturnType<typeof createClient>>) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, family_id, setup_completed, relationship")
    .eq("id", user.id)
    .single();

  if (
    !profile ||
    !isMemberRole(profile.role) ||
    !profile.setup_completed ||
    !profile.family_id
  ) {
    return null;
  }

  return { user, profile };
}

/** GET /api/household — fetch current user's family unit */
export async function GET() {
  const supabase = await createClient();
  const ctx = await getHouseholdContext(supabase);
  if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data: family, error } = await supabase
    .from("family_units")
    .select("*")
    .eq("id", ctx.profile.family_id)
    .single();

  if (error) {
    logError("household GET error", error, { route: "/api/household" });
    return NextResponse.json({ error: "Couldn't load your household. Try again." }, { status: 500 });
  }
  return NextResponse.json({ data: family });
}

/** PATCH /api/household — update current user's family unit info */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const ctx = await getHouseholdContext(supabase);
  if (!ctx) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!["primary", "spouse"].includes(ctx.profile.relationship ?? "")) {
    return NextResponse.json(
      { error: "Only the household primary or spouse can update household info." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // The household the form was opened on. It is only compared with the caller's
  // own household and never picks the row; older iPhone builds send none.
  const openedOn = body.household_id;
  if (openedOn !== undefined && typeof openedOn !== "string") {
    return NextResponse.json({ error: "Invalid household" }, { status: 400 });
  }
  if (openedOn !== undefined && openedOn !== ctx.profile.family_id) {
    return NextResponse.json({ error: HOUSEHOLD_CHANGED }, { status: 409 });
  }

  const result = householdUpdates(body, ctx.user.id);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  const { updates } = result;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("family_units")
    .update(updates)
    .eq("id", ctx.profile.family_id)
    .select()
    .maybeSingle();

  if (error?.code === PHONE_OWNER_REFUSED) {
    return NextResponse.json({ error: "Only that spouse can choose their own number." }, { status: 403 });
  }
  if (error) {
    logError("household PATCH error", error, { route: "/api/household" });
    return NextResponse.json({ error: "Couldn't save the household. Try again." }, { status: 500 });
  }
  // Row-level security re-checks membership when the update runs, so a caller
  // who moved household after the profile read matches no row.
  if (!data) return NextResponse.json({ error: HOUSEHOLD_CHANGED }, { status: 409 });

  return NextResponse.json({ data });
}
