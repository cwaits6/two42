import type { KeyValueStorage } from "@/groups/activeGroup";
import { logWarn } from "@/log";
import { parseUsage, reactionRow, recordUse, serializeUsage, usageKey, type ReactionUsage } from "@/shared/reactionUsage";

import { parseSkinTone, type SkinTone } from "./emojiList";

// The row is shared by every screen that takes reactions, so its log lines name no one screen.
const ROUTE = "/reactions";

/** Each person's most-used emoji, kept on this phone only. */
export type ReactionUsageStore = {
  /** The person's row if it has been read this launch, without waiting. */
  held(personId: string): string[] | null;
  /** The six emoji the person's row offers; the defaults when nothing readable is saved. */
  load(personId: string): Promise<string[]>;
  /** Counts one more reaction with `emoji`. */
  record(personId: string, emoji: string): Promise<void>;
  /** The skin tone the person last chose in the picker, if it has been read this launch. */
  heldSkinTone(personId: string): SkinTone | null;
  /** The skin tone the person last chose; the default when nothing readable is saved. */
  skinTone(personId: string): Promise<SkinTone>;
  /** Keeps the skin tone the person chose. */
  setSkinTone(personId: string, tone: SkinTone): Promise<void>;
  /** Removes what this phone kept for the person, and keeps nothing more for them this launch. */
  forget(personId: string): Promise<void>;
};

/** Where one person's chosen skin tone is kept on the device. */
export const skinToneKey = (personId: string): string => `two42.reactions.skinTone.${personId}`;

/** One read per person per launch, then held in memory. */
export function createReactionUsage(storage: KeyValueStorage, now: () => number = Date.now): ReactionUsageStore {
  const known = new Map<string, ReactionUsage>();
  const tones = new Map<string, SkinTone>();
  // A reaction still saving when the account was deleted must not write the person back.
  const forgotten = new Set<string>();
  // Writes run one after another: two started together would each count from the same read.
  let writing: Promise<void> = Promise.resolve();
  const inTurn = (write: () => Promise<void>) => (writing = writing.then(write));

  async function read(personId: string): Promise<ReactionUsage> {
    const before = known.get(personId);
    if (before) return before;
    let usage: ReactionUsage = [];
    try {
      usage = parseUsage(await storage.getItem(usageKey(personId)));
    } catch (error) {
      logWarn("Most-used emoji could not be read", error, { route: ROUTE });
    }
    // A reaction counted while this read was pending is newer than what it returned.
    const held = known.get(personId) ?? usage;
    known.set(personId, held);
    return held;
  }

  async function readTone(personId: string): Promise<SkinTone> {
    const before = tones.get(personId);
    if (before !== undefined) return before;
    let tone: SkinTone = 0;
    try {
      tone = parseSkinTone(await storage.getItem(skinToneKey(personId)));
    } catch (error) {
      logWarn("Skin tone could not be read", error, { route: ROUTE });
    }
    // A tone chosen while this read was pending is newer than what it returned.
    const held = tones.get(personId) ?? tone;
    tones.set(personId, held);
    return held;
  }

  return {
    heldSkinTone(personId) {
      return tones.get(personId) ?? null;
    },
    skinTone(personId) {
      return readTone(personId);
    },
    setSkinTone(personId, tone) {
      if (forgotten.has(personId)) return Promise.resolve();
      tones.set(personId, tone);
      return inTurn(async () => {
        try {
          await storage.setItem(skinToneKey(personId), String(tone));
        } catch (error) {
          // The tone still holds until the app is closed.
          logWarn("Skin tone could not be saved", error, { route: ROUTE });
        }
      });
    },
    held(personId) {
      const usage = known.get(personId);
      return usage ? reactionRow(usage) : null;
    },
    async load(personId) {
      return reactionRow(await read(personId));
    },
    record(personId, emoji) {
      return inTurn(async () => {
        if (forgotten.has(personId)) return;
        const usage = recordUse(await read(personId), emoji, now());
        known.set(personId, usage);
        try {
          await storage.setItem(usageKey(personId), serializeUsage(usage));
        } catch (error) {
          // The count still holds until the app is closed.
          logWarn("Most-used emoji could not be saved", error, { route: ROUTE });
        }
      });
    },
    forget(personId) {
      forgotten.add(personId);
      return inTurn(async () => {
        // Held as empty, not dropped: a read still pending would otherwise bring the saved row back.
        known.set(personId, []);
        tones.set(personId, 0);
        try {
          await storage.removeItem(usageKey(personId));
        } catch (error) {
          logWarn("Most-used emoji could not be removed", error, { route: ROUTE });
        }
        try {
          await storage.removeItem(skinToneKey(personId));
        } catch (error) {
          logWarn("Skin tone could not be removed", error, { route: ROUTE });
        }
      });
    },
  };
}
