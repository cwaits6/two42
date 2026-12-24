import type { CancelledEventRow, Removal } from "@/lib/events/cancelled";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { createClient } from "@/lib/supabase/server";

/** What the signed-in person can still restore, in one group or in all of theirs; null when it couldn't be read. */
export async function getCancelledEvents(groupId?: string): Promise<CancelledEventRow[] | null> {
  const supabase = await createClient();
  const { data, error } = await fetchAll((from, to) =>
    supabase
      .rpc("cancelled_events", groupId ? { _group_id: groupId } : {})
      .order("starts_at")
      .order("title")
      .order("event_id")
      .order("occurrence_date")
      .range(from, to),
  );
  if (error) logError("Failed to load the cancelled events", error);
  return data as CancelledEventRow[] | null;
}

/**
 * What the signed-in person took off their own calendar; row security gives nobody anyone else's. A failed
 * read hides nothing: a cancelled event they removed then shows again, still marked Cancelled.
 */
export async function getRemovals(): Promise<Removal[]> {
  const supabase = await createClient();
  const { data, error } = await fetchAll<Removal, { code: string }>((from, to) =>
    supabase.from("event_removals").select("event_id, occurrence_date").order("id").range(from, to),
  );
  if (error) logError("Failed to load what the reader removed from their calendar", error);
  return data ?? [];
}
