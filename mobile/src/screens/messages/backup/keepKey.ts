import * as Clipboard from "expo-clipboard";
import { Share } from "react-native";

import { API_URL } from "@/config";
import { savedKey } from "@/data/messages/backup";
import type { Viewer } from "@/data/types";
import { logWarn } from "@/log";
import { formalName, hasName } from "@/shared/names";

import { credentials, type SavePasswordResult } from "../../../../modules/two42-credentials";

import { KEY_ACCOUNT, KEY_TITLE } from "./copy";

/** The web app's host: the password app files the key under it, and AutoFill offers it back there. */
export function keyHost(url: string = API_URL): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.hostname : null;
  } catch {
    return null;
  }
}

/**
 * The name the key is saved under: each person's own, so two people saving on one password app
 * keep two entries, and a new key replaces only its person's. The first name, not a preferred
 * one, which changes less often; the account id when there is no name.
 */
export function keyAccount(viewer: Viewer): string {
  const name = { first_name: viewer.firstName, last_name: viewer.lastName, suffix: viewer.suffix };
  return `${KEY_ACCOUNT} (${hasName(name) ? formalName(name) : viewer.userId})`;
}

/**
 * `asked` when the phone took the request but doesn't say what the person chose, `declined` when
 * they refused, `failed` when no save could happen.
 */
export type SaveOutcome = SavePasswordResult["result"];

export async function saveToPasswordApp(viewer: Viewer, key: string): Promise<SaveOutcome> {
  const host = keyHost();
  if (!credentials) return notOffered("no_module");
  if (!host) return notOffered("no_host");
  try {
    const { result, code } = await credentials.savePassword(host, keyAccount(viewer), savedKey(key), KEY_TITLE);
    return result === "failed" ? notOffered(code) : result;
  } catch {
    // The error isn't read: it could carry the arguments, and the key is one.
    return notOffered("threw");
  }
}

function notOffered(code?: string): "failed" {
  logWarn("Messages key not offered to a password app", { code }, { step: "save_password" });
  return "failed";
}

/** The share sheet with the key alone; true when the person sent it somewhere. */
export async function shareKey(key: string): Promise<boolean> {
  try {
    const result = await Share.share({ message: savedKey(key) });
    return result.action === Share.sharedAction;
  } catch {
    return false;
  }
}

/** Whether the key is on the clipboard. */
export async function copyKey(key: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(savedKey(key));
  } catch {
    return false;
  }
}
