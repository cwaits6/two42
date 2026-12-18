import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "expo-crypto";
import { AppState } from "react-native";

import { createMessageShare } from "@/push/messageShare";

import { messagesFolder } from "../../../modules/two42-files";
import * as mlsModule from "../../../modules/two42-mls";

import type { Mls } from "./device";
import { messagesMls } from "./devMls";
import { createMessages, type Foreground } from "./index";
import { nativePhotoDeps } from "./photosNative";
import { createMessagesServer } from "./server";
import type { MessagesBackend } from "./types";

/** In front means active: a phone showing the app switcher or a system sheet is not reading messages. */
const foreground: Foreground = {
  active: () => AppState.currentState === "active",
  listen(onChange) {
    const subscription = AppState.addEventListener("change", (state) => onChange(state === "active"));
    return () => subscription.remove();
  },
};

export function createSupabaseMessages(client: SupabaseClient): MessagesBackend {
  return createMessages({
    server: createMessagesServer(client),
    // The module's device handle is a branded number; the engine only passes it back.
    mls: messagesMls(mlsModule as unknown as Mls, messagesFolder, __DEV__),
    folder: messagesFolder,
    photos: nativePhotoDeps(client),
    foreground,
    newId: randomUUID,
    share: createMessageShare(messagesFolder),
  });
}
