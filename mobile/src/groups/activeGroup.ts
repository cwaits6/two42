import { logWarn } from "@/log";
import { createStore, type Store } from "@/shared/store";

/** Saved values that survive a relaunch. */
export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

const KEY = "two42.activeGroup";
const ALL_KEY = "two42.allGroups";

/** All groups is offered only to a member of two or more groups. */
export function offersAllGroups(memberGroupIds: readonly unknown[]): boolean {
  return memberGroupIds.length >= 2;
}

/**
 * The store's value is the last single group chosen, which Prayer, Directory and
 * the Group tab show. `allGroups` is whether Home and Calendar show every group
 * instead; `select` leaves it as it is, so opening a group from a notification
 * keeps All groups on.
 */
export type ActiveGroupStore = Store<string | null> & {
  allGroups: Store<boolean>;
  /** Picks the saved group when the member still belongs to it, else their first group. */
  resolve(memberGroupIds: readonly string[]): Promise<string | null>;
  // These two return before the save: the phone's storage can stall behind another request, and no screen may wait for it.
  select(groupId: string): void;
  showAll(on: boolean): void;
  clear(): Promise<void>;
};

export function createActiveGroupStore(storage: KeyValueStorage): ActiveGroupStore {
  const store = createStore<string | null>(null);
  const allGroups = createStore(false);
  // Once chosen this launch, the in-memory value wins over storage, which may hold a write that failed.
  let allChosen = false;
  // Advanced by clear, so a resolve that began for the member before it writes nothing afterwards.
  let generation = 0;

  async function save(groupId: string | null) {
    try {
      if (groupId) await storage.setItem(KEY, groupId);
      else await storage.removeItem(KEY);
    } catch (error) {
      // The choice still holds for this launch; the next launch falls back to the first group.
      logWarn("Active group could not be saved", error, { route: "/g/[groupId]" });
    }
  }

  async function saveAll(on: boolean) {
    try {
      if (on) await storage.setItem(ALL_KEY, "1");
      else await storage.removeItem(ALL_KEY);
    } catch (error) {
      logWarn("All groups choice could not be saved", error, { route: "/g/[groupId]" });
    }
  }

  async function resolveAll(memberGroupIds: readonly string[], started: number) {
    let saved: string | null = null;
    try {
      saved = await storage.getItem(ALL_KEY);
    } catch (error) {
      logWarn("All groups choice could not be read", error, { route: "/g/[groupId]" });
    }
    if (started !== generation) return;
    const on = (allChosen ? allGroups.get() : allGroups.get() || saved === "1") && offersAllGroups(memberGroupIds);
    allGroups.set(on);
    if (on !== (saved === "1")) await saveAll(on);
  }

  return {
    ...store,
    allGroups,

    async resolve(memberGroupIds) {
      const started = generation;
      await resolveAll(memberGroupIds, started);
      if (started !== generation) return null;
      const current = store.get();
      let saved: string | null = null;
      try {
        saved = await storage.getItem(KEY);
      } catch (error) {
        logWarn("Active group could not be read", error, { route: "/g/[groupId]" });
      }
      if (started !== generation) return null;
      const pick =
        [current, saved].find((id): id is string => !!id && memberGroupIds.includes(id)) ??
        memberGroupIds[0] ??
        null;
      store.set(pick);
      if (pick !== saved) await save(pick);
      return pick;
    },

    select(groupId) {
      store.set(groupId);
      void save(groupId);
    },

    showAll(on) {
      allChosen = true;
      allGroups.set(on);
      void saveAll(on);
    },

    async clear() {
      generation += 1;
      store.set(null);
      allGroups.set(false);
      allChosen = false;
      // Both removals start before this yields, so a choice the next member makes while they finish is not removed.
      await Promise.all([save(null), saveAll(false)]);
    },
  };
}
