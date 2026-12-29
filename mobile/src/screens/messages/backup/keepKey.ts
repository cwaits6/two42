import * as Clipboard from "expo-clipboard";
import { Share } from "react-native";

import { savedKey } from "@/data/messages/backup";
import type { Viewer } from "@/data/types";
import { formalName, hasName } from "@/shared/names";

import { KEY_ACCOUNT } from "./copy";

export { keyHost } from "@/shared/keyHost";

/**
 * The name earlier versions saved the key under in a password app: each person's own, with the
 * first name, not a preferred one, or the account id when there is no name.
 */
export function keyAccount(viewer: Viewer): string {
  const name = { first_name: viewer.firstName, last_name: viewer.lastName, suffix: viewer.suffix };
  return `${KEY_ACCOUNT} (${hasName(name) ? formalName(name) : viewer.userId})`;
}

/** The share sheet with the key alone: whether the person sent it somewhere, closed it, or it never opened. */
export async function shareKey(key: string): Promise<"shared" | "closed" | "failed"> {
  try {
    const result = await Share.share({ message: savedKey(key) });
    return result.action === Share.sharedAction ? "shared" : "closed";
  } catch {
    return "failed";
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
