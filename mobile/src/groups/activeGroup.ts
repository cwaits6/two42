import { logWarn } from "@/log";
import { createStore, type Store } from "@/shared/store";

/** Saved values that survive a relaunch. */
export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const KEY = "two42.activeGroup";

export type ActiveGroupStore = Store<string | null> & {
  /** Picks the saved group when the member still belongs to it, else their first group. */
  resolve(memberGroupIds: readonly string[]): Promise<string | null>;
  select(groupId: string): Promise<void>;
  clear(): Promise<void>;
};

export function createActiveGroupStore(storage: KeyValueStorage): ActiveGroupStore {
  const store = createStore<string | null>(null);

  async function save(groupId: string | null) {
    try {
      if (groupId) await storage.setItem(KEY, groupId);
      else await storage.removeItem(KEY);
    } catch (error) {
      // The choice still holds for this launch; the next launch falls back to the first group.
      logWarn("Active group could not be saved", error, { route: "/g/[groupId]" });
    }
  }

  return {
    ...store,

    async resolve(memberGroupIds) {
      const current = store.get();
      let saved: string | null = null;
      try {
        saved = await storage.getItem(KEY);
      } catch (error) {
        logWarn("Active group could not be read", error, { route: "/g/[groupId]" });
      }
      const pick =
        [current, saved].find((id): id is string => !!id && memberGroupIds.includes(id)) ??
        memberGroupIds[0] ??
        null;
      store.set(pick);
      if (pick !== saved) await save(pick);
      return pick;
    },

    async select(groupId) {
      store.set(groupId);
      await save(groupId);
    },

    async clear() {
      store.set(null);
      await save(null);
    },
  };
}
