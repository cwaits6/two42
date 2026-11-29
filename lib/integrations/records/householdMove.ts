// What records_confirm_household() asks of the copy for each person it moves,
// for the routes that move someone with no household into one without it.
// Call on the service client with an `orgId` from the caller's validated anchor.
//
// Nothing about the anniversary needs undoing first: its source belongs to
// the household, not the person, so the joiner brings none, and the new
// household's own records_household_anniversary row decides whether the copy
// may write its date. A copy planned before the move read no household and is
// refused as stale.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Once the move is written: the next refresh copies `profileId` in full, which
 * can bring in the new household's anniversary. Never throws; answers its
 * failure, for the caller to log, or null.
 */
export async function copyInFullAfterMove(
  service: SupabaseClient<Database>,
  orgId: string,
  profileId: string,
): Promise<unknown> {
  try {
    const { error } = await service
      .from("records_person_state")
      .update({ copied_at: null })
      .eq("org_id", orgId)
      .eq("profile_id", profileId)
      .not("copied_at", "is", null);
    return error ?? null;
  } catch (err) {
    return err ?? new Error("write threw");
  }
}
