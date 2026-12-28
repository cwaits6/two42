import { ReadError } from "@/data/backend";
import type { OpenConversation } from "@/data/messages/types";
import { pageMemory } from "@/shared/pageMemory";

/** Each holds a conversation's messages, so far fewer than the pages kept; the one closed longest ago goes first. */
export const CLOSED_KEPT = 5;

type Kept = {
  conversation: OpenConversation;
  /** The screens showing it now: a conversation and its Details share one. */
  screens: Set<() => void>;
  open: boolean;
};

const kept = new Map<string, Kept>();

export const conversationKey = (userId: string, conversationId: string) => `${userId} ${conversationId}`;

/** What is open on a screen stays there until that screen closes it, but is not kept after. */
function forgetAll(): void {
  kept.clear();
}
pageMemory.alsoClear(forgetAll);

function trim(): void {
  const closed = [...kept].filter(([, k]) => k.screens.size === 0);
  for (const [key] of closed.slice(0, Math.max(0, closed.length - CLOSED_KEPT))) kept.delete(key);
}

function open(key: string, entry: Kept): void {
  if (entry.open) return;
  entry.open = true;
  entry.conversation.resume().catch((error: unknown) => {
    // With no connection it stays as this phone has it, as an open conversation does.
    if (!(error instanceof ReadError) || !error.refused) return;
    if (kept.get(key) === entry) kept.delete(key);
    for (const gone of [...entry.screens]) gone();
  });
}

export const keptConversations = {
  /** The conversation from an earlier opening, up to date with this phone and listening again, or null. */
  wake(key: string): OpenConversation | null {
    const entry = kept.get(key);
    if (!entry) return null;
    open(key, entry);
    return entry.conversation;
  },

  /**
   * Says a screen shows this conversation; call the answer when it no longer does. The last screen to
   * leave closes it, and it is kept. `gone` runs if the viewer turns out not to be in it any more.
   */
  show(key: string, conversation: OpenConversation, gone: () => void): () => void {
    let entry = kept.get(key);
    if (entry?.conversation !== conversation) {
      const shared = entry && entry.screens.size > 0;
      entry = { conversation, screens: new Set(), open: true };
      // Two screens that opened it at the same moment hold one each, and the first one is kept.
      if (!shared) kept.set(key, entry);
    }
    const mine = entry;
    open(key, mine);
    mine.screens.add(gone);
    return () => {
      mine.screens.delete(gone);
      if (mine.screens.size > 0) return;
      mine.open = false;
      mine.conversation.close();
      if (kept.get(key) !== mine) return;
      kept.delete(key);
      kept.set(key, mine);
      trim();
    };
  },

  /** For a chat the viewer left. */
  drop(key: string): void {
    kept.delete(key);
  },

  size: () => kept.size,
};
