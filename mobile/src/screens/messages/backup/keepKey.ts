import * as Clipboard from "expo-clipboard";
import { Share } from "react-native";

import { API_URL } from "@/config";
import { savedKey } from "@/data/messages/backup";
import type { Viewer } from "@/data/types";
import { formalName, hasName } from "@/shared/names";

import { credentials } from "../../../../modules/two42-credentials";

import { KEY_ACCOUNT } from "./copy";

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

/** True only when the phone's password app says it saved the key. */
export async function saveToPasswordApp(viewer: Viewer, key: string): Promise<boolean> {
  const host = keyHost();
  if (!credentials || !host) return false;
  try {
    return (await credentials.savePassword(host, keyAccount(viewer), savedKey(key))) === "saved";
  } catch {
    return false;
  }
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

export async function copyKey(key: string): Promise<void> {
  await Clipboard.setStringAsync(savedKey(key));
}
