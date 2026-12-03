import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { ProfileRecords } from "@/shared/recordsTypes";

import { ReadError } from "./backend";
import type { Viewer } from "./types";

/**
 * Which of the member's own details came from the church's records, read as
 * the member the way the web's readProfileRecords does. Throws when either read
 * fails: a form shown without it would offer a locked field, and the database
 * would quietly keep the church's value while the save reported success.
 */
export async function ownProfileRecords(client: SupabaseClient, viewer: Viewer): Promise<ProfileRecords> {
  const [settings, values] = await Promise.all([
    client.from("records_field_settings").select("field, mode").eq("org_id", viewer.orgId),
    client
      .from("records_field_values")
      .select("field, state, church_value")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", viewer.userId)
      .neq("field", "anniversary"),
  ]);
  const error = settings.error ?? values.error;
  if (error) {
    throw new ReadError(logError("Church records labels read failed", error, { route: "/profile/edit", step: "records_labels" }));
  }
  return {
    settings: Object.fromEntries((settings.data ?? []).map((row) => [row.field, row.mode])),
    values: Object.fromEntries(
      (values.data ?? []).map((row) => [row.field, { state: row.state, churchValue: row.church_value }]),
    ),
  } as ProfileRecords;
}
