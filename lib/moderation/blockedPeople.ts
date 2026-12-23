import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/log";
import { fillPerson, hiddenById, type HiddenPerson } from "@/lib/people/hiddenPeople";
import type { NameParts } from "@/lib/names";
import type { Database } from "@/lib/supabase/database.types";
import { fetchAll } from "@/lib/supabase/fetchAll";

/**
 * The ids of the people the viewer blocked. Pass the request client: row
 * security shows a person only the blocks they made. `orgId` must come from
 * an anchor the caller already validated.
 */
export async function readBlockedIds(
  client: SupabaseClient<Database>,
  orgId: string,
  viewerId: string,
): Promise<{ data: Set<string> | null; error: PostgrestError | null }> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("blocked_people")
      .select("blocked_id")
      .eq("org_id", orgId)
      .eq("blocker_id", viewerId)
      .order("blocked_id")
      .range(from, to),
  );
  return error ? { data: null, error } : { data: new Set((data ?? []).map((row) => row.blocked_id)), error: null };
}

export interface BlockedPerson {
  id: string;
  /** Null when the viewer can no longer see their name. */
  person: NameParts | null;
}

/** The people the viewer blocked, newest first, for Settings; null when they couldn't be read, or when `hidden`, the hidden people the viewer shares a group with, couldn't. */
export async function listBlockedPeople(
  client: SupabaseClient<Database>,
  orgId: string,
  viewerId: string,
  hidden: HiddenPerson[] | null,
): Promise<BlockedPerson[] | null> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("blocked_people")
      .select("blocked_id, person:profiles!blocked_people_blocked_fkey(first_name, last_name, preferred_name, suffix)")
      .eq("org_id", orgId)
      .eq("blocker_id", viewerId)
      .order("created_at", { ascending: false })
      .order("blocked_id")
      .range(from, to)
      .returns<{ blocked_id: string; person: NameParts | null }[]>(),
  );
  if (error) {
    logError("Reading blocked people failed", error);
    return null;
  }
  if (!hidden) return null;
  const byId = hiddenById(hidden);
  return (data ?? []).map((row) => ({ id: row.blocked_id, person: fillPerson(row.person, row.blocked_id, byId) }));
}
