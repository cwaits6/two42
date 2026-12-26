import type { EventItemList } from "@/lib/events/items";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

/**
 * One date's "What's needed" list, keyed like an answer. Null when the list is
 * not this person's to see, and "failed" when it couldn't be read, which must
 * not pass for an empty list.
 */
export async function getEventItems(eventId: string, date: string): Promise<EventItemList | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_items_list", { _event_id: eventId, _date: date });
  if (error) {
    logError("Failed to load an event's list of what's needed", error, { ids: { event: eventId } });
    return "failed";
  }
  return (data ?? null) as EventItemList | null;
}
