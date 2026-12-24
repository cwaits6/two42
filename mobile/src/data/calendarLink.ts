// A calendar subscription's token is stored hashed and can't be read back, so
// the web app makes each one and answers with it once.
import type { SupabaseClient } from "@supabase/supabase-js";

import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";

import { webUrl } from "@/config";
import { logError, logWarn } from "@/log";

import { memberHeaders } from "./memberHeaders";
import type { CalendarLinkToken } from "./backend";
import type { Viewer } from "./types";

const ROUTE = "/api/calendar/subscription-token";

const FAILED = "Couldn't create your calendar link.";
// The web's failure lines for this request, by response status.
const NEXT_STEP: Partial<Record<number, string>> = {
  401: "Sign in again, then try again.",
  403: "You don't have permission to do that.",
  429: "Wait a minute, then try again.",
};
const refused = (status: number): string => `${FAILED} ${NEXT_STEP[status] ?? "Try again."}`;

/** Asks the web app for a new link token as the signed-in member. The token is never logged. */
export async function requestCalendarToken(client: SupabaseClient): Promise<CalendarLinkToken> {
  let response: Response;
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const access = data.session?.access_token;
    if (!access) return { ok: false, message: refused(401) };
    response = await fetch(webUrl(ROUTE), {
      method: "POST",
      headers: { Accept: "application/json", ...memberHeaders(access) },
    });
  } catch (error) {
    logError("Calendar link request failed", error, { route: ROUTE });
    return { ok: false, message: `${FAILED} Check your connection and try again.` };
  }
  if (response.ok) {
    // A sign-in page that fetch followed a redirect to answers 200 too; only a token proves the link was made.
    const body: unknown = await response.json().catch(() => null);
    const token = body && typeof body === "object" ? (body as { token?: unknown }).token : null;
    if (typeof token === "string" && token) return { ok: true, token };
  }
  logError("Calendar link request refused", { status: response.status }, { route: ROUTE });
  return { ok: false, message: refused(response.ok ? 0 : response.status) };
}

/**
 * Whether `token` is still the member's link: making one on the web replaces
 * it, and the old link then subscribes to nothing. Compared by the stored
 * SHA-256 hash, the same one the web keeps. True when the row can't be read,
 * so a failed read never replaces a link that still works.
 */
export async function calendarTokenCurrent(client: SupabaseClient, viewer: Viewer, token: string): Promise<boolean> {
  const { data, error } = await client
    .from("calendar_subscription_tokens")
    .select("token_hash")
    .eq("org_id", viewer.orgId)
    .eq("user_id", viewer.userId)
    .maybeSingle();
  if (error) {
    logWarn("Calendar link check failed", error, { route: ROUTE, step: "calendar_subscription_tokens" });
    return true;
  }
  if (!data) return false;
  return data.token_hash === (await digestStringAsync(CryptoDigestAlgorithm.SHA256, token));
}
