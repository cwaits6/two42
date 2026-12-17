/** What the assignments route works out before and after it fills a date. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCoupleMember } from "@/lib/serving/couple";
import { logError } from "@/lib/log";

/**
 * The people a request puts on a date: `profileIds`, one person or two
 * different people, or the single `profileId`. Null for anything else.
 */
export function attendeeIdsFrom(body: { profileIds?: unknown; profileId?: unknown } | null | undefined): string[] | null {
  const raw: unknown = body?.profileIds ?? (body?.profileId === undefined ? undefined : [body.profileId]);
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2) return null;
  if (!raw.every((id): id is string => typeof id === "string" && id !== "")) return null;
  if (raw.length === 2 && raw[0] === raw[1]) return null;
  return raw;
}

/**
 * Whether two people are a couple who can serve together on this team: both
 * on the team, both the primary or spouse of one household. The same rule as
 * findSpouse(). Null when the roster could not be read, which is not a "no".
 */
export async function isCoupleOnTeam(
  supabase: SupabaseClient,
  opts: { orgId: string; teamId: string; ids: string[] },
): Promise<boolean | null> {
  // The profile embed is org-safe by the composite FK from the org-filtered roster row.
  const { data, error } = await supabase
    .from("team_members")
    .select("profile_id, profiles!inner(id, family_id, relationship)")
    .eq("team_id", opts.teamId)
    .eq("org_id", opts.orgId)
    .in("profile_id", opts.ids);
  if (error) {
    logError("Serving couple check failed", error, { ids: { team: opts.teamId } });
    return null;
  }
  const people = (data ?? []).map(
    (row) => row.profiles as unknown as { id: string; family_id: string | null; relationship: string | null },
  );
  if (opts.ids.length !== 2 || people.length !== 2) return false;
  const [a, b] = people;
  return a.id !== b.id && isCoupleMember(a) && isCoupleMember(b) && a.family_id === b.family_id;
}

/**
 * Who gets the You're serving email: the people the request put on the date
 * who were not on it before, and never the person who made the change.
 * `added` is how many people the change itself says it added. When `before`
 * disagrees with it, the date changed after `before` was read, so everyone
 * requested is told rather than someone being missed.
 */
export function newlyAssigned(ids: string[], before: string[], actorId: string, added?: number): string[] {
  const fresh = ids.filter((id) => !before.includes(id));
  const told = added === undefined || fresh.length === added ? fresh : ids;
  return told.filter((id) => id !== actorId);
}
