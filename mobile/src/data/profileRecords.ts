import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { ProfileRecords } from "@/shared/recordsTypes";

import { ReadError, type WriteResult } from "./backend";
import type { Viewer } from "./types";

/**
 * Which of a person's details came from the church's records, read as the
 * member the way the web's readProfileRecords does: their own, or those of a
 * household member they may edit. Throws when a read fails: a form shown
 * without it would offer a locked field, and the database would quietly keep
 * the church's value while the save reported success. Only the member's own
 * notice is ever read.
 */
export async function ownProfileRecords(
  client: SupabaseClient,
  viewer: Viewer,
  profileId: string = viewer.userId,
): Promise<ProfileRecords> {
  const own = profileId === viewer.userId;
  const [settings, values, notice] = await Promise.all([
    client.from("records_field_settings").select("field, mode").eq("org_id", viewer.orgId),
    client
      .from("records_field_values")
      .select("field, state, church_value")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", profileId)
      .neq("field", "anniversary"),
    own
      ? client
          .from("records_person_state")
          .select("notice_filled_at, notice_seen_at")
          .eq("org_id", viewer.orgId)
          .eq("profile_id", viewer.userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const error = settings.error ?? values.error ?? notice.error;
  if (error) {
    throw new ReadError(logError("Church records labels read failed", error, { route: "/profile/edit", step: "records_labels" }), error);
  }
  const state = notice.data as { notice_filled_at?: string | null; notice_seen_at?: string | null } | null;
  return {
    settings: Object.fromEntries((settings.data ?? []).map((row) => [row.field, row.mode])),
    values: Object.fromEntries(
      (values.data ?? []).map((row) => [row.field, { state: row.state, churchValue: row.church_value }]),
    ),
    noticeDue: own && !!state?.notice_filled_at && !state.notice_seen_at,
  } as ProfileRecords;
}

/**
 * The household's own details from the records: its address, home phone and
 * anniversary. Null when none came from the records; throws when a read
 * fails, as for people.
 */
export async function ownHouseholdRecords(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
): Promise<ProfileRecords | null> {
  const [settings, values, anniversary] = await Promise.all([
    client.from("records_field_settings").select("field, mode").eq("org_id", viewer.orgId),
    client
      .from("records_household_values")
      .select("field, state, church_value")
      .eq("org_id", viewer.orgId)
      .eq("family_id", householdId),
    client
      .from("records_household_anniversary")
      .select("state, church_value")
      .eq("org_id", viewer.orgId)
      .eq("family_id", householdId)
      .maybeSingle(),
  ]);
  const error = settings.error ?? values.error ?? anniversary.error;
  if (error) {
    throw new ReadError(
      logError("Church records household labels read failed", error, { route: "/household", step: "records_household_labels" }),
      error,
    );
  }
  const rows = [
    ...((values.data ?? []) as { field: string; state: string; church_value: unknown }[]),
    ...(anniversary.data ? [{ field: "anniversary", ...(anniversary.data as { state: string; church_value: unknown }) }] : []),
  ];
  if (rows.length === 0) return null;
  return {
    settings: Object.fromEntries((settings.data ?? []).map((row) => [row.field, row.mode])),
    values: Object.fromEntries(rows.map((row) => [row.field, { state: row.state, churchValue: row.church_value }])),
    noticeDue: false,
  } as ProfileRecords;
}

/** Marks the member's one-time church records notice as seen. */
export async function dismissRecordsNotice(client: SupabaseClient, viewer: Viewer): Promise<WriteResult> {
  const { data, error } = await client
    .from("records_person_state")
    .update({ notice_seen_at: new Date().toISOString() })
    .eq("org_id", viewer.orgId)
    .eq("profile_id", viewer.userId)
    .select("profile_id");
  // A refused update matches no rows and reports no error.
  if (!error && data && data.length > 0) return { ok: true };
  logError("Church records notice dismiss failed", error ?? { code: "no_rows" }, { route: "/profile", step: "records_person_state" });
  return { ok: false, message: "Couldn't save that. Try again." };
}

export interface SuggestedChild {
  id: string;
  first_name: string;
  last_name: string;
  birth_month: number | null;
  birth_day: number | null;
  graduation_year: number | null;
}

/**
 * The children the church's records suggest for this household. RLS shows
 * them only to its primary and spouse, and only while the church suggests
 * children. A failed read shows no card: nothing is offered wrongly.
 */
export async function readSuggestedChildren(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
): Promise<SuggestedChild[]> {
  const { data, error } = await client
    .from("records_child_suggestions")
    .select("id, first_name, last_name, birth_month, birth_day, graduation_year")
    .eq("org_id", viewer.orgId)
    .eq("family_id", householdId)
    .eq("state", "open")
    .order("first_name");
  if (error) {
    logError("Suggested children read failed", error, { route: "/household", step: "records_child_suggestions" });
    return [];
  }
  return ((data ?? []) as (Omit<SuggestedChild, "first_name" | "last_name"> & { first_name: string | null; last_name: string | null })[]).flatMap(
    (row) => (row.first_name && row.last_name ? [{ ...row, first_name: row.first_name, last_name: row.last_name }] : []),
  );
}

// Raised for a suggestion that isn't this household's to decide, or is already decided.
const NOT_AVAILABLE = "RC001";

/** Adds a suggested child to the household, or dismisses the suggestion for good. */
export async function decideSuggestedChild(
  client: SupabaseClient,
  rpc: "records_add_suggested_child" | "records_dismiss_suggested_child",
  child: Pick<SuggestedChild, "id" | "first_name">,
): Promise<WriteResult> {
  const { error } = await client.rpc(rpc, { _suggestion_id: child.id });
  if (!error) return { ok: true };
  // The list is read again either way: the suggestion may have been decided on another device.
  if (error.code === NOT_AVAILABLE) return { ok: false, message: "This suggestion is no longer available.", changed: true };
  logError("Suggested child decision failed", error, { route: "/household", step: rpc });
  const action = rpc === "records_add_suggested_child" ? `add ${child.first_name}` : "dismiss this suggestion";
  return { ok: false, message: `Couldn't ${action}. Try again.`, changed: true };
}
