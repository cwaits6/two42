import * as SecureStore from "expo-secure-store";

import type { Viewer } from "@/data/types";
import { logWarn } from "@/log";
import { createStore } from "@/shared/store";

const ROUTE = "/g/[groupId]";
/** Holds the id of the person whose church had Messages off when last asked. Nothing is kept while it is on. */
const OFF_KEY = "two42.messagesOff";

/** `on`: the last answer this launch, which stays through a later read and a failed one; null before the first. */
type Answer = { viewerId: string; on: boolean | null; phase: "reading" | "answered" | "failed" };

export const messagesAnswer = createStore<Answer | null>(null);

// Counts reads, so an answer overtaken by a newer read, or meant for someone signed in before, is dropped.
let reads = 0;
let saved: string | null = null;
let writing: Promise<void> = Promise.resolve();

// One write at a time, so a slow removal can't undo a save made after it.
function write(run: () => Promise<void>): Promise<void> {
  writing = writing.then(run).catch((error: unknown) => {
    saved = null;
    logWarn("Messages setting not kept", error, { route: ROUTE, step: "messages_off" });
  });
  return writing;
}

function save(viewerId: string, on: boolean): void {
  const next = `${viewerId}:${on}`;
  if (saved === next) return;
  saved = next;
  void write(() => (on ? SecureStore.deleteItemAsync(OFF_KEY) : SecureStore.setItemAsync(OFF_KEY, viewerId)));
}

/** Asks whether the church has Messages on, once per person until a read fails; `again` asks whatever is known. */
export function askMessages(viewer: Viewer, read: (viewer: Viewer) => Promise<boolean>, again = false): void {
  const viewerId = viewer.userId;
  const known = messagesAnswer.get();
  const mine = known?.viewerId === viewerId ? known : null;
  if (mine && mine.phase !== "failed" && !again) return;
  const on = mine?.on ?? null;
  const count = ++reads;
  messagesAnswer.set({ viewerId, on, phase: "reading" });
  void read(viewer).then(
    (answer) => {
      if (count !== reads) return;
      messagesAnswer.set({ viewerId, on: answer, phase: "answered" });
      save(viewerId, answer);
    },
    () => {
      if (count === reads) messagesAnswer.set({ viewerId, on, phase: "failed" });
    },
  );
}

/**
 * Takes a church admin's own saved change as the answer, so their Messages tab follows it at once.
 * A read already on its way may have started before the save, so it is dropped.
 */
export function messagesSettingSaved(viewer: Viewer, on: boolean): void {
  reads += 1;
  messagesAnswer.set({ viewerId: viewer.userId, on, phase: "answered" });
  save(viewer.userId, on);
}

/** Whether this person's church had Messages off when this phone was last told. Read at once, for the first frame. */
export function rememberedOff(viewerId: string): boolean {
  try {
    return SecureStore.getItem(OFF_KEY) === viewerId;
  } catch (error) {
    logWarn("Kept Messages setting not read", error, { route: ROUTE, step: "messages_off" });
    return false;
  }
}

/** Forgets this launch's answer and leaves what the phone keeps, as closing the app does. */
export function resetMessagesAnswer(): void {
  reads += 1;
  saved = null;
  messagesAnswer.set(null);
}

/** Forgets the answer, on the phone too, when the person it was for signs out. */
export function forgetMessagesAnswer(): Promise<void> {
  resetMessagesAnswer();
  return write(() => SecureStore.deleteItemAsync(OFF_KEY));
}
