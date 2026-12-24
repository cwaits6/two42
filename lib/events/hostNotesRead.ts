import type { HostNote } from "@/lib/events/hostNotes";
import { logError } from "@/lib/log";
import type { createClient } from "@/lib/supabase/server";

/**
 * The hosts' notes the viewer was told of, newest first; null when they couldn't be read. `isWhole` is
 * for the page of a repeating event opened without a date, which also shows those about the whole event.
 */
export async function getHostNotes(
  supabase: Awaited<ReturnType<typeof createClient>>,
  key: { eventId: string; date: string },
  isWhole: boolean,
): Promise<HostNote[] | null> {
  const { data, error } = await supabase.rpc("event_notes", { _event_id: key.eventId, _occurrence_date: key.date, _whole: isWhole });
  if (error) logError("Failed to load the hosts' notes about an event", error, { step: "event_notes", ids: { event: key.eventId } });
  return error ? null : data;
}
