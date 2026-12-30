import { createClient, processLock, type SupabaseClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/config";
import { logWarn } from "@/log";
import { READS_CANCELLED_EVENTS } from "@/shared/cancelledEventsHeader";

import { fromBase64 } from "../../modules/two42-mls/src/wire";

import type { SavedSession } from "./messages/lock";

// The session is kept in the Keychain rather than plain app storage.
const keychainStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

/** Where the auth client keeps the session: its own default name, spelled out so `savedSession` reads the same item. */
export const sessionItem = (url: string) => `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;

/** The `session_id` in an access token; null when it can't be read. */
function sessionIdIn(accessToken: unknown): string | null {
  if (typeof accessToken !== "string") return null;
  const part = (accessToken.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
  const bytes = fromBase64(part.padEnd(Math.ceil(part.length / 4) * 4, "="));
  try {
    const { session_id: id } = JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as { session_id?: unknown };
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/**
 * The sign-in kept on this phone, read from the keychain itself: with no connection and an expired
 * token the auth client answers that there is none, while the person is still signed in.
 */
export async function savedSession(): Promise<SavedSession> {
  try {
    const raw = await keychainStorage.getItem(sessionItem(SUPABASE_URL));
    if (!raw) return "none";
    const saved = JSON.parse(raw) as { access_token?: unknown; user?: { id?: unknown } } | null;
    const userId = saved?.user?.id;
    return typeof userId === "string" ? { userId, sessionId: sessionIdIn(saved?.access_token) } : "unreadable";
  } catch (error) {
    logWarn("Saved session not readable", { code: (error as { code?: unknown } | null)?.code }, { route: "/sign-in", step: "saved_session" });
    return "unreadable";
  }
}

/** A client that signs nobody in and saves nothing, for what the server is asked about a sign-in that isn't this phone's now. */
export function createSignedOutClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "two42-signed-out" },
  });
}

export function createSupabaseClient(): SupabaseClient {
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: READS_CANCELLED_EVENTS },
    auth: {
      storage: keychainStorage,
      storageKey: sessionItem(SUPABASE_URL),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: "pkce",
      lock: processLock,
    },
  });
  // Refresh tokens only while the app is on screen, as the client cannot run timers in the background.
  AppState.addEventListener("change", (state) => {
    if (state === "active") void client.auth.startAutoRefresh();
    else void client.auth.stopAutoRefresh();
  });
  return client;
}
