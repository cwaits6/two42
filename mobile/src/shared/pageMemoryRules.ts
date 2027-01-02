import { AppState } from "react-native";

import { forgetOnSignOut } from "@/auth/forgetOnSignOut";
import type { SessionState } from "@/auth/session";
import type { GroupMembership, Viewer } from "@/data/types";

import { pageMemory } from "./pageMemory";
import type { Store } from "./store";

/**
 * Empties the page memory when the phone stops being signed in as the person whose pages it
 * holds, and when the system runs short of memory. A block, and a change in what the person
 * may see, empty it from where they happen.
 */
export function startPageMemoryRules(session: Pick<Store<SessionState>, "get" | "subscribe">): void {
  forgetOnSignOut(session, { clear: async () => pageMemory.clear() });
  AppState.addEventListener("memoryWarning", () => pageMemory.clear());
}

let access: string | null = null;

/**
 * Empties the page memory when the person's role, church, groups or permissions differ from the
 * last read of them: what a page held may be more than they can see now.
 */
export function noteAccess(viewer: Viewer | null, groups: readonly GroupMembership[]): void {
  const next = JSON.stringify([viewer, groups]);
  if (access !== null && access !== next) pageMemory.clear();
  access = next;
}
