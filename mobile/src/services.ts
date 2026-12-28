import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

import { createAccount } from "@/auth/account";
import { sweepMessages } from "@/auth/forgetMessages";
import { forgetOnSignOut } from "@/auth/forgetOnSignOut";
import { createSessionStore } from "@/auth/session";
import { DEMO_MODE, RESET_REDIRECT } from "@/config";
import type { Backend } from "@/data/backend";
import { createSupabaseClient, savedSession } from "@/data/supabaseClient";
import { createSupabaseBackend } from "@/data/supabaseBackend";
import { createDemoBackend } from "@/demo/backend";
import { createActiveGroupStore } from "@/groups/activeGroup";
import { createPushDevices, type PushDb, type PushDevices } from "@/push/devices";
import { forgetThisDevice, resumeRegistration, unregisterThisDevice } from "@/push/notifications";
import { forgetLockAnswer } from "@/screens/messages/lock/lockState";
import { forgetMessagesAnswer } from "@/screens/messages/messagesAnswer";
import { forgetReportTarget } from "@/screens/reportTarget";
import { setWebSignIn } from "@/shared/openWeb";
import { createStore } from "@/shared/store";
import { startPageMemoryRules } from "@/shared/pageMemoryRules";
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
  beforeSignOut: async ({ deleteMessages }) => {
    try {
      return await unregisterThisDevice(pushDevices);
    } finally {
      // While still signed in, so the server hears about this phone's Messages device too.
      const state = session.get();
      if (state.status === "signedIn") await backend.leaveMessages(state.userId, deleteMessages ? "delete" : "keep");
    }
  },
  forgetDevice: async () => {
    const state = session.get();
    const forgotten = [forgetThisDevice(), ...(state.status === "signedIn" ? [backend.forgetMessages(state.userId)] : [])];
    const failed = (await Promise.allSettled(forgotten)).find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  },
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
forgetOnSignOut(session, { clear: async () => forgetLockAnswer() });
startPageMemoryRules(session);

sweepMessages(
  session,
  {
    listen(onChange) {
      const subscription = AppState.addEventListener("change", (state) => onChange(state === "active"));
      return () => subscription.remove();
    },
  },
  () => backend.sweepMessages(),
);

/**
 * The id of the sign-in this phone holds. A password change makes a new one for the same person, and the
 * server sends a message's text only to a phone registered under a sign-in that still exists.
 */
export const signInId = createStore<string | null>(null);

if (!DEMO_MODE) {
  session.subscribe(() => {
    void savedSession().then((saved) => signInId.set(typeof saved === "object" ? saved.sessionId : null));
  });
}
