import { useEffect, useRef } from "react";
import { Alert } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";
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
// Counts block changes, for the prayer and announcement screens to read again: the database hides a blocked person's posts.
const blockChanges = createStore(0);

/** Calls `onChange` after each block or unblock that landed while the screen is mounted. */
export function useBlockChanges(onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => blockChanges.subscribe(() => latest.current()), []);
}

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

/**
 * Reads the viewer's blocks from the server and keeps every screen's copy in
 * step with them. A block or unblock that lands while the read is out makes
 * it read again, so what it returns is the server's list after that change.
 */
export async function readBlockedPeople(viewer: Viewer): Promise<string[]> {
  for (let attempt = 1; ; attempt += 1) {
    asked = viewer.userId;
    const startedAt = writes;
    reads += 1;
    const read = reads;
    const ids = await backend.blockedPeople(viewer).catch((error: unknown) => {
      if (read === reads && asked === viewer.userId) asked = null;
      throw error;
    });
    if (read !== reads || asked !== viewer.userId) return ids;
    if (startedAt === writes || attempt === 3) {
      blockedFor.set({ viewerId: viewer.userId, ids: new Set(ids) });
      return ids;
    }
  }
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
const HIDDEN_EXPLAINED = "Their prayer requests and comments are hidden from you on the web and in the iPhone app.";
/** What a block leaves showing: posts that don't name them, and posts in groups the blocker looks after. */
export const BLOCK_EXCEPTIONS =
  "Anonymous requests, comments with the name hidden, and posts in groups where you lead or moderate still show.";
const MESSAGES_EXPLAINED =
  "Neither of you can start a direct message with the other or add the other to a chat, and neither of you can send in the direct message you have.";

/** What the Block confirm says; the Messages sentence only where the church has Messages on. */
export function blockExplained(messagesOn: boolean): string {
  return [HIDDEN_EXPLAINED, BLOCK_EXCEPTIONS, messagesOn ? MESSAGES_EXPLAINED : null, "They aren’t told."].filter(Boolean).join(" ");
}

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
  // A page kept from before would show the blocked person's posts again until its read landed.
  pageMemory.clear();
  blockChanges.set(blockChanges.get() + 1);
  return true;
}

/** Block confirms in a system alert first; Unblock goes straight away. */
export function toggleBlock(viewer: Viewer, person: BlockTarget, blocked: boolean, messagesOn = true): void {
  if (blocked) {
    void setBlocked(viewer, person, false);
    return;
  }
  Alert.alert(blockTitle(person), blockExplained(messagesOn), [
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
  blockChanges.set(0);
}
