import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { logError } from "@/lib/log";

export type PrayerTeam = { id: string; name: string };

/**
 * The group's prayer team, or null when it is off. The client is a parameter
 * and so untyped as to privilege; `orgId` must be the caller's
 * already-validated org. A read error throws, so it never reads as "off".
 */
export async function getPrayerTeam(
  client: SupabaseClient<Database>,
  orgId: string,
  groupId: string
): Promise<PrayerTeam | null> {
  const { data: settings, error } = await client
    .from("group_settings")
    .select("prayer_team_id")
    .eq("org_id", orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) {
    logError("Failed to load the group's prayer team", error);
    throw new Error("Failed to load the group's prayer team");
  }
  if (!settings?.prayer_team_id) return null;

  const { data: team, error: teamError } = await client
    .from("teams")
    .select("id, name")
    .eq("org_id", orgId)
    .eq("id", settings.prayer_team_id)
    .maybeSingle();
  if (teamError) {
    logError("Failed to load the group's prayer team", teamError);
    throw new Error("Failed to load the group's prayer team");
  }
  return team;
}
