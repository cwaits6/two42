import type { SupabaseClient } from "@supabase/supabase-js";
import { getRandomBytes, randomUUID } from "expo-crypto";
import { AppState } from "react-native";

import { SUPABASE_URL } from "@/config";
import { createSignedOutClient, savedSession } from "@/data/supabaseClient";
import { dismissDelivered } from "@/push/delivered";
import { createMessageShare } from "@/push/messageShare";
import { keyHost } from "@/shared/keyHost";

import { credentials } from "../../../modules/two42-credentials";
import { messagesFolder } from "../../../modules/two42-files";
import { nativeLock } from "../../../modules/two42-lock";
import * as mlsModule from "../../../modules/two42-mls";

import type { Mls } from "./device";
import { messagesMls } from "./devMls";
import { createMessages, type Foreground } from "./index";
import { createPasskeys, type Passkeys } from "./passkey";
import { nativePhotoDeps } from "./photosNative";
import { createMessagesServer } from "./server";
import { createSignInState } from "./signInState";
import type { MessagesBackend } from "./types";

/** In front means active: a phone showing the app switcher or a system sheet is not reading messages. */
const foreground: Foreground = {
  active: () => AppState.currentState === "active",
  listen(onChange) {
    const subscription = AppState.addEventListener("change", (state) => onChange(state === "active"));
    return () => subscription.remove();
  },
};

/** The phone's passkeys, made once: Messages takes the secret that signing in left in them. */
export function createPhonePasskeys(client: SupabaseClient): Passkeys {
  return createPasskeys({
    native: credentials,
    host: keyHost(),
    auth: () => client.auth.passkey,
    async registered(id) {
      const { data, error } = await client.rpc("passkey_registered", { _credential_id: id });
      return error || typeof data !== "boolean" ? null : data;
    },
    random: getRandomBytes,
  });
}

export function createSupabaseMessages(client: SupabaseClient, passkeys: Passkeys): MessagesBackend {
  let signedOutClient: SupabaseClient | null = null;
  return createMessages({
    server: createMessagesServer(client),
    // The module's device handle is a branded number; the engine only passes it back.
    mls: messagesMls(mlsModule as unknown as Mls, messagesFolder, __DEV__),
    folder: messagesFolder,
    photos: nativePhotoDeps(client),
    passkeys,
    foreground,
    newId: randomUUID,
    share: createMessageShare(messagesFolder),
    dismissNotifications: dismissDelivered,
    lock: nativeLock,
    saved: savedSession,
    signInState: createSignInState(() => (signedOutClient ??= createSignedOutClient())),
    url: SUPABASE_URL,
  });
}
