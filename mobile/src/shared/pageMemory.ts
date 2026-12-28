/**
 * The last data of the pages opened while the app is running, so a page opened again shows at once.
 * It lives in memory only and is never written to the phone or to a log.
 */

/** Enough for the pages a person moves between; the ones used longest ago go first. */
export const PAGE_MEMORY_LIMIT = 60;

export function createPageMemory(limit = PAGE_MEMORY_LIMIT) {
  // A Map keeps its order of insertion, so the first key is always the one used longest ago.
  const held = new Map<string, unknown>();
  const clears = new Set<() => void>();
  let generation = 0;
  return {
    get<T>(key: string): { data: T } | null {
      if (!held.has(key)) return null;
      const data = held.get(key) as T;
      held.delete(key);
      held.set(key, data);
      return { data };
    },
    /** Keeps `data`, unless the memory was cleared after the read that brought it started. */
    set(key: string, data: unknown, readIn: number): void {
      if (readIn !== generation) return;
      held.delete(key);
      held.set(key, data);
      for (const oldest of held.keys()) {
        if (held.size <= limit) break;
        held.delete(oldest);
      }
    },
    remove(key: string): void {
      held.delete(key);
    },
    clear(): void {
      generation += 1;
      held.clear();
      for (const clear of clears) clear();
    },
    /** Adds something kept elsewhere, such as closed conversations, that has to go whenever this does. */
    alsoClear(clear: () => void): void {
      clears.add(clear);
    },
    /** Goes up with every clear. A read notes it at the start and hands it to `set`. */
    generation: () => generation,
    size: () => held.size,
  };
}

export const pageMemory = createPageMemory();
