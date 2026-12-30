import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import { MESSAGES_ROUTE } from "./server";

/** `unclear` is every answer but the server's own three words, and never a reason to delete anything. */
export type SignInAnswer = "active" | "ended" | "no_account" | "unclear";

const TIMEOUT_MS = 15_000;

/**
 * Asks two42's server whether a sign-in still exists. `client` has no session of its own, so the
 * question isn't tied to someone else who is signed in on the phone.
 */
export function createSignInState(client: () => Pick<SupabaseClient, "rpc">) {
  return async (profileId: string, sessionId: string | null): Promise<SignInAnswer> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const { data, error } = await client()
        .rpc("sign_in_state", { _profile_id: profileId, _session_id: sessionId })
        .abortSignal(controller.signal);
      if (!error && (data === "active" || data === "ended" || data === "no_account")) return data;
      logWarn("Sign-in check unclear", error ?? { code: "answer" }, { route: MESSAGES_ROUTE, step: "sign_in_state" });
    } catch (error) {
      logWarn("Sign-in check failed", error, { route: MESSAGES_ROUTE, step: "sign_in_state" });
    } finally {
      clearTimeout(timer);
    }
    return "unclear";
  };
}
