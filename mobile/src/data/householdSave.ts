import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";

import type { WriteResult } from "./backend";
import { callWeb, field } from "./householdWrites";
import type { HouseholdUpdate } from "./types";

const ROUTE = "/household";
const SAVE_FAILED = "Couldn't save the household. Try again.";
const SIGNED_OUT = "Couldn't save the household. Sign in again, then try again.";
const REFUSED = "Only that spouse can choose their own number. Choose a shared home phone, or ask them to.";
const NOT_YOURS = "Only the household's primary member or spouse can change it.";
const MOVED = "Your household changed. Go back and open it again.";
// The web app's own words for its two refusals, which share a status.
const PHONE_REFUSAL = "Only that spouse can choose their own number.";
const ROLE_REFUSAL = "Only the household primary or spouse can update household info.";

/**
 * Saves the member's household through the web app. Row-level security lets
 * any member of a household update its row; the route is what limits a save
 * to the household's primary and spouse, so the write goes through it. The
 * route saves whichever household the member is in when it runs, so the save
 * first checks that is still the one the form was opened on.
 */
export async function saveHouseholdThroughWeb(
  client: SupabaseClient,
  householdId: string,
  update: HouseholdUpdate | Record<string, string>,
): Promise<WriteResult> {
  try {
    const current = await callWeb(client, "/api/household");
    if (current === "signedOut" || current.status === 401) return { ok: false, message: SIGNED_OUT };
    const currentId = current.status === 200 ? field(field(current.body, "data"), "id") : undefined;
    if (typeof currentId !== "string") {
      logError("Household check refused", { status: current.status }, { route: ROUTE, step: "household" });
      return { ok: false, message: SAVE_FAILED };
    }
    if (currentId !== householdId) return { ok: false, message: MOVED };

    const answer = await callWeb(client, "/api/household", { method: "PATCH", body: JSON.stringify(update) });
    if (answer === "signedOut" || answer.status === 401) return { ok: false, message: SIGNED_OUT };
    if (answer.status === 200 && field(field(answer.body, "data"), "id") === householdId) return { ok: true };
    logError("Household save refused", { status: answer.status }, { route: ROUTE, step: "household" });
    if (answer.status === 403) {
      const said = field(answer.body, "error");
      if (said === PHONE_REFUSAL) return { ok: false, message: REFUSED };
      if (said === ROLE_REFUSAL) return { ok: false, message: NOT_YOURS };
    }
  } catch (error) {
    logError("Household save failed", error, { route: ROUTE, step: "household" });
  }
  return { ok: false, message: SAVE_FAILED };
}
