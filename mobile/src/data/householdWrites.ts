import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError } from "@/log";

import { memberHeaders } from "./memberHeaders";
import { ReadError, type WriteResult } from "./backend";
import type { FamilyMemberRelationship, MemberSearchResult, NewHouseholdPerson, Viewer } from "./types";

const ROUTE = "/household";
// Android's fetch has no deadline of its own, so a stalled request would hold the screen forever.
const WEB_TIMEOUT_MS = 20_000;

export type WebAnswer = { status: number; body: unknown } | "signedOut";

/**
 * Calls a web app route as the signed-in member. A request it does not accept
 * as signed in is redirected to the sign-in page, which fetch follows to a 200
 * page, so callers prove success by the body's shape, never the status alone.
 */
export async function callWeb(client: SupabaseClient, path: string, init: RequestInit = {}, timeoutMs = WEB_TIMEOUT_MS): Promise<WebAnswer> {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) return "signedOut";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(webUrl(path), {
      ...init,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...memberHeaders(token) },
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
      body = null;
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export const field = (body: unknown, key: string): unknown =>
  body && typeof body === "object" ? (body as Record<string, unknown>)[key] : undefined;

export const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * People with an account and no household whose name matches. Searched
 * through the web app, which holds the rules for who may be found and reads
 * each address through the directory's hide setting.
 */
export async function searchMembersToAdd(client: SupabaseClient, query: string): Promise<MemberSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, `/api/household/search-members?q=${encodeURIComponent(q)}`);
  } catch (error) {
    throw new ReadError(logError("Member search failed", error, { route: ROUTE, step: "search_members" }), error);
  }
  const rows = answer === "signedOut" ? null : field(answer.body, "data");
  if (answer === "signedOut" || answer.status !== 200 || !Array.isArray(rows)) {
    const status = answer === "signedOut" ? 401 : answer.status;
    throw new ReadError(logError("Member search refused", { status }, { route: ROUTE, step: "search_members" }), { status });
  }
  return rows
    .filter((row) => typeof field(row, "id") === "string")
    .map((row) => ({
      id: field(row, "id") as string,
      first_name: text(field(row, "first_name")),
      last_name: text(field(row, "last_name")),
      preferred_name: text(field(row, "preferred_name")),
      suffix: text(field(row, "suffix")),
      email: text(field(row, "email")),
    }));
}

const LINK_FAILED = "Couldn't add them to your household. Try again.";
const LINK_SIGNED_OUT = "Couldn't add them to your household. Sign in again, then try again.";
const LINK_TAKEN = "They're already in a household. Ask a church admin to move them.";

/**
 * Adds a person with an account to the member's household. Writing another
 * person's household needs the web app's service access, so this goes
 * through its route.
 */
export async function addMemberToHousehold(
  client: SupabaseClient,
  profileId: string,
  relationship: FamilyMemberRelationship,
): Promise<WriteResult> {
  try {
    const answer = await callWeb(client, "/api/household/link-member", {
      method: "POST",
      body: JSON.stringify({ profile_id: profileId, relationship }),
    });
    if (answer === "signedOut" || answer.status === 401) return { ok: false, message: LINK_SIGNED_OUT };
    if (answer.status === 409) return { ok: false, message: LINK_TAKEN };
    if (answer.status === 200 && field(field(answer.body, "data"), "profile_id") === profileId) return { ok: true };
    logError("Household add refused", { status: answer.status }, { route: ROUTE, step: "link_member" });
  } catch (error) {
    logError("Household add failed", error, { route: ROUTE, step: "link_member" });
  }
  return { ok: false, message: LINK_FAILED };
}

/** Lists someone without an account in the household; row-level security admits only its primary and spouse. */
export async function addHouseholdPerson(
  client: SupabaseClient,
  householdId: string,
  person: NewHouseholdPerson,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("family_members")
    .insert({ family_id: householdId, ...person })
    .select("id");
  if (!error && data && data.length > 0) return { ok: true };
  logError("Household person add failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "family_members" });
  return { ok: false, message: `Couldn't save ${person.first_name}. Try again.` };
}

/** Removes someone without an account from the household. */
export async function removeHouseholdPerson(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
  personId: string,
  firstName: string,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("family_members")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("family_id", householdId)
    .eq("id", personId)
    .is("claimed_profile_id", null)
    .select("id");
  // A refused delete matches no rows and reports no error.
  if (!error && data && data.length > 0) return { ok: true };
  logError("Household person remove failed", error ?? { code: "no_rows" }, {
    route: ROUTE,
    step: "family_members",
    ids: { person: personId },
  });
  return { ok: false, message: `Couldn't remove ${firstName}. Try again.` };
}
