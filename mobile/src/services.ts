import * as SecureStore from "expo-secure-store";

import { createAccount } from "@/auth/account";
import { forgetMessagesOnSignOut } from "@/auth/forgetMessages";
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
import { forgetMessagesAnswer } from "@/screens/messages/messagesAnswer";
import { forgetReportTarget } from "@/screens/reportTarget";
import { setWebSignIn } from "@/shared/openWeb";
import { forgetSharedFiles } from "@/ui/sharedFiles";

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
  passkeySignIn: () => backend.passkeys.signIn(),
  beforeSignOut: async () => {
    const stopped = await unregisterThisDevice(pushDevices);
    // While still signed in, so the server forgets this phone's Messages device too.
    const state = session.get();
    if (state.status === "signedIn") await backend.forgetMessages(state.userId).catch(() => undefined);
    return stopped;
  },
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
forgetOnSignOut(session, { clear: async () => forgetReportTarget() });
forgetOnSignOut(session, { clear: async () => forgetSharedFiles() });
forgetOnSignOut(session, { clear: forgetMessagesAnswer });
forgetOnSignOut(session, { clear: async () => backend.passkeys.forgetSignIn() });

forgetMessagesOnSignOut(session, (profileId) => backend.forgetMessages(profileId));
