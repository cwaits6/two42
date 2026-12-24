import { createClient, processLock, type SupabaseClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/config";
import { READS_CANCELLED_EVENTS } from "@/shared/cancelledEventsHeader";

// The session is kept in the Keychain rather than plain app storage.
const keychainStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
};

export function createSupabaseClient(): SupabaseClient {
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: READS_CANCELLED_EVENTS },
    auth: {
      storage: keychainStorage,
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
