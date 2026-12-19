import { useEffect } from "react";
import { Alert } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { createStore, useStore } from "@/shared/store";

import { forgetMessageable } from "./messagesState";

/** Someone who can be blocked: a person with an account in one of the viewer's conversations or groups. */
export type BlockTarget = { id: string; firstName: string };

const blockedFor = createStore<{ viewerId: string; ids: ReadonlySet<string> } | null>(null);
let asked: string | null = null;
// Each write counts one up, so a read that started before it can't put back what it changed.
let writes = 0;
// Each read takes the next number, so only the latest read's answer is kept.
let reads = 0;
const busy = new Set<string>();

function ask(viewer: Viewer): void {
  if (asked === viewer.userId) return;
  asked = viewer.userId;
  const startedAt = writes;
  reads += 1;
  const read = reads;
  void backend.blockedPeople(viewer).then(
    (ids) => {
      if (read === reads && asked === viewer.userId && startedAt === writes) blockedFor.set({ viewerId: viewer.userId, ids: new Set(ids) });
    },
    () => {
      // Asked again the next time a screen mounts.
      if (read === reads && asked === viewer.userId) asked = null;
    },
  );
}

/** The people the viewer blocked; null until read, so Block and Unblock aren't offered on a guess. */
export function useBlockedIds(viewer: Viewer): ReadonlySet<string> | null {
  const known = useStore(blockedFor);
  useEffect(() => {
    ask(viewer);
  }, [viewer]);
  return known?.viewerId === viewer.userId ? known.ids : null;
}

export const blockTitle = (person: BlockTarget) => `Block ${person.firstName}?`;
export const BLOCK_EXPLAINED =
  "Neither of you can start a direct message with the other or add the other to a chat, and neither of you can send in the direct message you have. They aren’t told.";

/** Blocks or unblocks, and keeps every screen's copy in step. A failure says so in a system alert. */
export async function setBlocked(viewer: Viewer, person: BlockTarget, blocked: boolean): Promise<boolean> {
  if (busy.has(person.id)) return false;
  busy.add(person.id);
  const result = await (blocked ? backend.blockPerson(viewer, person.id) : backend.unblockPerson(viewer, person.id)).catch(() => ({
    ok: false as const,
    message: `Couldn’t ${blocked ? "block" : "unblock"} that person. Check your connection and try again.`,
  }));
  busy.delete(person.id);
  if (!result.ok) {
    Alert.alert(blocked ? "Not blocked" : "Not unblocked", result.message);
    return false;
  }
  // Someone else signed in meanwhile: their list and the read under way for it stay as they are.
  if (asked !== null && asked !== viewer.userId) return true;
  writes += 1;
  const known = blockedFor.get();
  const ids = new Set(known?.viewerId === viewer.userId ? known.ids : []);
  if (blocked) ids.add(person.id);
  else ids.delete(person.id);
  blockedFor.set({ viewerId: viewer.userId, ids });
  // Who may be messaged changes with a block, so Message on a Directory entry reads it again.
  forgetMessageable();
  return true;
}

/** Block confirms in a system alert first; Unblock goes straight away. */
export function toggleBlock(viewer: Viewer, person: BlockTarget, blocked: boolean): void {
  if (blocked) {
    void setBlocked(viewer, person, false);
    return;
  }
  Alert.alert(blockTitle(person), BLOCK_EXPLAINED, [
    { text: "Cancel", style: "cancel" },
    { text: "Block", style: "destructive", onPress: () => void setBlocked(viewer, person, true) },
  ]);
}

/** For tests: forgets what was read. */
export function resetBlocks(): void {
  asked = null;
  writes = 0;
  reads = 0;
  busy.clear();
  blockedFor.set(null);
}
