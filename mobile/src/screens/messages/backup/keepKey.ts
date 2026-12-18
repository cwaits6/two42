import * as Clipboard from "expo-clipboard";
import { Share } from "react-native";

import { API_URL } from "@/config";
import { savedKey } from "@/data/messages/backup";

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

/** True only when the phone's password app says it saved the key. */
export async function saveToPasswordApp(key: string): Promise<boolean> {
  const host = keyHost();
  if (!credentials || !host) return false;
  try {
    return (await credentials.savePassword(host, KEY_ACCOUNT, savedKey(key))) === "saved";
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
