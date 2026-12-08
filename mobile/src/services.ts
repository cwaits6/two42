import * as SecureStore from "expo-secure-store";

import { createAccount } from "@/auth/account";
import { forgetOnSignOut } from "@/auth/forgetOnSignOut";
import { createSessionStore } from "@/auth/session";
import { DEMO_MODE, RESET_REDIRECT } from "@/config";
import type { Backend } from "@/data/backend";
import { createSupabaseClient } from "@/data/supabaseClient";
import { createSupabaseBackend } from "@/data/supabaseBackend";
import { createDemoBackend } from "@/demo/backend";
import { createActiveGroupStore } from "@/groups/activeGroup";
import { createPushDevices, type PushDb, type PushDevices } from "@/push/devices";
import { forgetThisDevice, resumeRegistration, unregisterThisDevice } from "@/push/notifications";
import { setWebSignIn } from "@/shared/openWeb";

function create(): { backend: Backend; push: PushDevices | null } {
  if (DEMO_MODE) return { backend: createDemoBackend(), push: null };
  const client = createSupabaseClient();
  return { backend: createSupabaseBackend(client), push: createPushDevices(client as unknown as PushDb) };
}

const created = create();

export const backend = created.backend;

setWebSignIn((path) => backend.webSignInUrl(path));

/** Null in the demo build, which has no server to register with. */
export const pushDevices = created.push;

export const session = createSessionStore(backend.auth, {
  redirectTo: RESET_REDIRECT,
  beforeSignOut: () => unregisterThisDevice(pushDevices),
  forgetDevice: forgetThisDevice,
});

export const account = createAccount(backend.auth, { redirectTo: RESET_REDIRECT });

session.subscribe(() => {
  if (session.get().status === "signedOut") resumeRegistration();
});

export const activeGroup = createActiveGroupStore({
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
});

forgetOnSignOut(session, activeGroup);
