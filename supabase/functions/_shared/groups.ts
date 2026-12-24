// Per-group settings for the cron-triggered Edge Functions. Every query here
// carries the org_id the caller resolved through
// forEachOrg() — see _shared/orgs.ts for why the filter text is the boundary.
//
// Deliberately free of any @supabase/supabase-js import so it can be unit
// tested offline against the structural types below.

import { logError } from "./log.ts";

interface QueryResult<T> {
  data: T | null;
  error: { message: string } | null;
}

/** The narrow slice of the Supabase client this module needs. */
export interface GroupClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: unknown): {
        eq(column: string, value: unknown): {
          maybeSingle(): PromiseLike<QueryResult<{ serving_link_mode: string | null }>>;
        };
      };
    };
  };
}

export type ServingLinkMode = "signed" | "login";

/**
 * The group's serving link mode, falling back to `envDefault` when the group
 * has no settings row. Throws on query failure: an unresolvable link mode
 * must not silently degrade every link to unsigned.
 */
export async function resolveGroupLinkMode(
  supabase: GroupClient,
  orgId: string,
  groupId: string,
  envDefault: string,
): Promise<ServingLinkMode> {
  const { data, error } = await supabase
    .from("group_settings")
    .select("serving_link_mode")
    .eq("org_id", orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) logError("group_settings query failed", error, { ids: { org: orgId, group: groupId } });
  if (error) throw new Error(`group_settings query failed: ${error.message}`);
  return (data?.serving_link_mode ?? envDefault) === "login" ? "login" : "signed";
}
