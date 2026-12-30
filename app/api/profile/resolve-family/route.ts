import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import type { FoundHousehold } from "@/lib/family/links";
import { logError } from "@/lib/log";
import { displayName, hasName } from "@/lib/names";

/**
 * POST /api/profile/resolve-family
 *
 * Accepts { last_name: string } and returns up to 5 households the caller may
 * already see: those named "[LastName] Family", then those with a person of that
 * last name, both without regard to case.
 *
 * Response: { matches: [{ id, family_name, members: [{ name, relationship, id, can_link, in_family }] }] }.
 * Installed app versions read only the name and the relationship.
 */
export async function POST(request: Request) {
  const supabase = await createClient();

  // Must be authenticated
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const { last_name } = body as { last_name?: string };

  if (!last_name || typeof last_name !== "string" || !last_name.trim()) {
    return NextResponse.json({ matches: [] });
  }

  const { data, error } = await supabase.rpc("setup_households", { _last_name: last_name });

  if (error) {
    logError("resolve-family error", error, { route: "/api/profile/resolve-family" });
    return NextResponse.json({ error: "Query failed" }, { status: 500 });
  }

  // One row for each person, with a household's people together and in order.
  const matches: FoundHousehold[] = [];
  for (const row of data ?? []) {
    let household = matches.find((m) => m.id === row.household_id);
    if (!household) {
      household = { id: row.household_id, family_name: row.family_name, members: [] };
      matches.push(household);
    }
    const named = hasName(row);
    household.members.push({
      name: named ? displayName(row) : "Unknown",
      relationship: row.relationship,
      id: row.person_id,
      can_link: named && row.can_link,
      in_family: row.in_family,
    });
  }

  return NextResponse.json({ matches });
}
