import type { KeyValueStorage } from "@/groups/activeGroup";
import { logWarn } from "@/log";
import { parseUsage, reactionRow, recordUse, serializeUsage, usageKey, type ReactionUsage } from "@/shared/reactionUsage";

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
  /** Removes what this phone kept for the person. */
  forget(personId: string): Promise<void>;
};

/** One read per person per launch, then held in memory. */
export function createReactionUsage(storage: KeyValueStorage, now: () => number = Date.now): ReactionUsageStore {
  const known = new Map<string, ReactionUsage>();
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

  return {
    held(personId) {
      const usage = known.get(personId);
      return usage ? reactionRow(usage) : null;
    },
    async load(personId) {
      return reactionRow(await read(personId));
    },
    record(personId, emoji) {
      return inTurn(async () => {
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
      return inTurn(async () => {
        // Held as empty, not dropped: a read still pending would otherwise bring the saved row back.
        known.set(personId, []);
        try {
          await storage.removeItem(usageKey(personId));
        } catch (error) {
          logWarn("Most-used emoji could not be removed", error, { route: ROUTE });
        }
      });
    },
  };
}
