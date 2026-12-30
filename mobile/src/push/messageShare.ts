import * as SecureStore from "expo-secure-store";

import { logWarn } from "@/log";

import { toBase64 } from "../../modules/two42-mls/src/wire";

/**
 * What the notification service extension reads to open a pushed message,
 * kept in the app group it shares with the app: who is signed in
 * (`current.json`), each conversation's MLS group and title and the names of
 * its people (`<profileId>/push.json`), and the key of that person's store,
 * in a keychain item of the same group. The extension reads them and writes
 * nothing; see docs/design/MESSAGES-ENCRYPTION.md.
 */
export type ShareFolder = {
  appGroup?(): string | null;
  sharedRoot?(): string | null;
  sharedWrite(file: string, text: string): Promise<void>;
  sharedRemove(path: string): Promise<void>;
};

/** The keychain calls, so tests can stand in for them. */
export type ShareKeychain = {
  set(name: string, value: string, group: string): Promise<void>;
  remove(name: string, group: string): Promise<void>;
};

/** A conversation as the extension names it on the lock screen. */
export type SharedConversation = { id: string; kind: "direct" | "chat"; group: string; title: string };

export type MessageShare = {
  /** After the person's device opens: who is signed in, and the key to their store. */
  open(profileId: string, storeKey: Uint8Array): Promise<void>;
  /** After the conversation list is built: what a push from each one shows. */
  names(profileId: string, conversations: SharedConversation[], people: Record<string, string>): Promise<void>;
  /**
   * Once the person isn't signed in; their folder goes when their messages are locked or deleted. Someone else's stays,
   * and with `someoneElse` signed in so does whoever this app hasn't named since it started: without the
   * person's key, naming them opens nothing.
   */
  forget(profileId: string, someoneElse?: boolean): Promise<void>;
  /** While nobody is signed in: a push has nobody to open for. */
  clear(): Promise<void>;
};

const ROUTE = "/messages";
const CURRENT = "current.json";
const VERSION = 1;

/** The keychain item that holds a person's store key for the extension. */
export function shareKeyName(profileId: string): string {
  return `mls.push.${profileId}`;
}

export const secureShareKeychain: ShareKeychain = {
  async set(name, value, group) {
    await SecureStore.setItemAsync(name, value, {
      accessGroup: group,
      // As the store key itself: readable for a push while the phone is locked, never copied to another phone.
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  },
  async remove(name, group) {
    await SecureStore.deleteItemAsync(name, { accessGroup: group });
  },
};

/** Null in a build without the extension. A failure here costs only the push's text, so it is logged and dropped. */
export function createMessageShare(folder: ShareFolder | null, keychain: ShareKeychain = secureShareKeychain): MessageShare | null {
  // Optional calls: a build from before the extension has no such functions.
  const group = folder?.appGroup?.() ?? null;
  if (!folder || !group || !folder.sharedRoot?.()) return null;
  let lastNames: string | null = null;
  /** Whose phone the extension takes this to be, as far as this app has said since it started. */
  let current: string | null = null;

  async function quietly(step: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      logWarn("Message push details not shared", error, { route: ROUTE, step });
    }
  }

  return {
    async open(profileId, storeKey) {
      await quietly("share_open", async () => {
        await keychain.set(shareKeyName(profileId), toBase64(storeKey), group);
        current = profileId;
        await folder.sharedWrite(CURRENT, JSON.stringify({ v: VERSION, profileId }));
      });
    },

    async names(profileId, conversations, people) {
      const text = JSON.stringify({
        v: VERSION,
        conversations: Object.fromEntries(conversations.map((c) => [c.id, { kind: c.kind, group: c.group, title: c.title }])),
        people,
      });
      // The list is built on every visit; the file changes far less often.
      if (text === lastNames) return;
      await quietly("share_names", async () => {
        await folder.sharedWrite(`${profileId}/push.json`, text);
        lastNames = text;
      });
    },

    async forget(profileId, someoneElse = false) {
      // Separate, so a key that will not delete still leaves the extension no current person.
      await quietly("share_forget", () => keychain.remove(shareKeyName(profileId), group));
      if (current === null ? someoneElse : current !== profileId) return;
      lastNames = null;
      current = null;
      await quietly("share_forget", () => folder.sharedRemove(CURRENT));
    },

    async clear() {
      lastNames = null;
      current = null;
      await quietly("share_forget", () => folder.sharedRemove(CURRENT));
    },
  };
}
