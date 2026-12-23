import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";

/**
 * The events of these groups whose quick Going opens their page, a moved date
 * by its series. Read as the signed-in person, so only events they can see.
 * Null when it couldn't be read.
 */
export async function getFormEventIds(groupIds: string[]): Promise<string[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_ids_opening_form", { _group_ids: groupIds });
  if (!error) return data ?? [];
  logError("Failed to load which events open their answer form", error);
  return null;
}
