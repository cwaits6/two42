import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { getGroupMemberships } from "@/lib/groups/server";
import { logError } from "@/lib/log";
import { isAuthor, type PrayerKeys } from "@/lib/prayer/crypto";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

export interface PrayerWriter {
  userId: string;
  /** From the caller's own RLS-scoped profile; every service write filters on it. */
  orgId: string;
  keys: PrayerKeys;
}

/**
 * Who is reading or writing the group's prayer requests, or the response that
 * refuses them. A non-member gets the
 * same 404 as a group that does not exist.
 */
export async function prayerWriter(groupId: string): Promise<PrayerWriter | Response> {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const memberships = isUuid(groupId) ? await getGroupMemberships() : [];
  const group = memberships.find((m) => m.id === groupId);
  if (!group) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const { data: profile, error } = await supabase.from("profiles").select("org_id").eq("id", user.id).maybeSingle();
  if (error || !profile) {
    logError("Failed to read the writer's profile for a prayer request", error);
    return NextResponse.json({ error: "Save failed" }, { status: 500 });
  }

  const keys = loadPrayerKeys();
  if (!keys) {
    logError("Prayer keys are not configured");
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }

  return { userId: user.id, orgId: profile.org_id, keys };
}

export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The request as the signed-in person reads it, so the database alone decides
 * whether they may see it: no row means a 404. Writes that follow stay on the
 * service key, keyed to the id this returned.
 */
export async function readPrayerRequest(writer: PrayerWriter, groupId: string, requestId: string) {
  const supabase = await createClient();
  return supabase
    .from("prayer_wall")
    .select(
      "id, body, body_ciphertext, author_hash, is_anonymous, is_answered, mine, audience, prayer_team_id, updated_at, can_moderate",
    )
    .eq("org_id", writer.orgId)
    .eq("group_id", groupId)
    .eq("id", requestId)
    .maybeSingle();
}

export type ReadableRequest = NonNullable<Awaited<ReturnType<typeof readPrayerRequest>>["data"]>;

/** Whether the writer posted the request, by name or, on an anonymous one, by its author hash. */
export function wroteRequest(
  writer: PrayerWriter,
  row: Pick<ReadableRequest, "id" | "mine" | "is_anonymous" | "author_hash">,
): boolean {
  if (row.mine) return true;
  return row.is_anonymous && !!row.author_hash && isAuthor(writer.keys, writer.orgId, row.id, writer.userId, row.author_hash);
}
