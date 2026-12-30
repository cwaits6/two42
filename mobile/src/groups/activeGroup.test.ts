import { createActiveGroupStore, offersAllGroups, type KeyValueStorage } from "./activeGroup";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const storage: KeyValueStorage & { values: Map<string, string> } = {
    values,
    getItem: jest.fn(async (key: string) => values.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      values.delete(key);
    }),
  };
  return storage;
}

describe("active group store", () => {
  it("restores the saved group when the member still belongs to it", async () => {
    const store = createActiveGroupStore(memoryStorage({ "two42.activeGroup": "g2" }));
    expect(await store.resolve(["g1", "g2"])).toBe("g2");
    expect(store.get()).toBe("g2");
  });

  it("falls back to the first group when the saved one is gone, and saves that", async () => {
    const storage = memoryStorage({ "two42.activeGroup": "old" });
    const store = createActiveGroupStore(storage);
    expect(await store.resolve(["g1", "g2"])).toBe("g1");
    expect(storage.values.get("two42.activeGroup")).toBe("g1");
  });

  it("is empty for a member with no groups", async () => {
    const storage = memoryStorage({ "two42.activeGroup": "old" });
    const store = createActiveGroupStore(storage);
    expect(await store.resolve([])).toBeNull();
    expect(storage.values.has("two42.activeGroup")).toBe(false);
  });

  it("keeps a group switched to in this launch over the saved one", async () => {
    const storage = memoryStorage({ "two42.activeGroup": "g1" });
    const store = createActiveGroupStore(storage);
    store.select("g2");
    expect(await store.resolve(["g1", "g2"])).toBe("g2");
    expect(storage.values.get("two42.activeGroup")).toBe("g2");
  });

  it("notifies listeners on a switch and forgets the group on clear", async () => {
    const storage = memoryStorage();
    const store = createActiveGroupStore(storage);
    const listener = jest.fn();
    store.subscribe(listener);
    store.select("g3");
    expect(listener).toHaveBeenCalledTimes(1);
    await store.clear();
    expect(store.get()).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it("still switches when the phone can't save the choice", async () => {
    const storage = memoryStorage();
    storage.setItem = jest.fn(async () => {
      throw new Error("keychain locked");
    });
    const store = createActiveGroupStore(storage);
    store.select("g1");
    expect(store.get()).toBe("g1");
  });
});

describe("a phone storage that never answers", () => {
  const never = () => new Promise<never>(() => {});

  it("does not hold up a switch or the All groups choice", () => {
    const store = createActiveGroupStore({ getItem: never, setItem: never, removeItem: never });
    store.select("g2");
    expect(store.get()).toBe("g2");
    store.showAll(true);
    expect(store.allGroups.get()).toBe(true);
    store.showAll(false);
    expect(store.allGroups.get()).toBe(false);
  });
});

describe("a resolve still running when the store is cleared", () => {
  const saved = { "two42.activeGroup": "g2", "two42.allGroups": "1" };

  /** Holds the read of one key until released, so clear can run while resolve waits on it. */
  function heldRead(heldKey: string) {
    const storage = memoryStorage(saved);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    storage.getItem = jest.fn(async (key: string) => {
      const value = storage.values.get(key) ?? null;
      if (key === heldKey) await held;
      return value;
    });
    return { storage, release };
  }

  it.each(["two42.allGroups", "two42.activeGroup"])("writes nothing when cleared during the read of %s", async (key) => {
    const { storage, release } = heldRead(key);
    const store = createActiveGroupStore(storage);
    const resolving = store.resolve(["g1", "g2"]);
    // Lets resolve reach the held read.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await store.clear();
    release();

    expect(await resolving).toBeNull();
    expect(store.get()).toBeNull();
    expect(store.allGroups.get()).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it("resolves for the next member afterwards", async () => {
    const storage = memoryStorage(saved);
    const store = createActiveGroupStore(storage);
    await store.clear();
    expect(await store.resolve(["g3", "g4"])).toBe("g3");
    expect(store.allGroups.get()).toBe(false);
  });
});

describe("All groups", () => {
  it("is offered only to a member of two or more groups", () => {
    expect(offersAllGroups([])).toBe(false);
    expect(offersAllGroups(["g1"])).toBe(false);
    expect(offersAllGroups(["g1", "g2"])).toBe(true);
  });

  it("comes back after a relaunch, with the last single group kept for the other tabs", async () => {
    const store = createActiveGroupStore(memoryStorage({ "two42.activeGroup": "g2", "two42.allGroups": "1" }));
    expect(await store.resolve(["g1", "g2"])).toBe("g2");
    expect(store.allGroups.get()).toBe(true);
  });

  it("is dropped and forgotten when the member is in fewer than two groups", async () => {
    const storage = memoryStorage({ "two42.activeGroup": "g1", "two42.allGroups": "1" });
    const store = createActiveGroupStore(storage);
    await store.resolve(["g1"]);
    expect(store.allGroups.get()).toBe(false);
    expect(storage.values.has("two42.allGroups")).toBe(false);
  });

  it("stays on when a group is opened, and is saved", async () => {
    const storage = memoryStorage();
    const store = createActiveGroupStore(storage);
    store.showAll(true);
    store.select("g2");
    expect(store.allGroups.get()).toBe(true);
    expect(storage.values.get("two42.allGroups")).toBe("1");
    expect(await store.resolve(["g1", "g2"])).toBe("g2");
    expect(store.allGroups.get()).toBe(true);
  });

  it("is forgotten when turned off or cleared", async () => {
    const storage = memoryStorage();
    const store = createActiveGroupStore(storage);
    store.showAll(true);
    store.showAll(false);
    expect(storage.values.has("two42.allGroups")).toBe(false);
    store.showAll(true);
    await store.clear();
    expect(store.allGroups.get()).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it("still shows when the phone can't save the choice", async () => {
    const storage = memoryStorage();
    storage.setItem = jest.fn(async () => {
      throw new Error("keychain locked");
    });
    const store = createActiveGroupStore(storage);
    store.showAll(true);
    expect(store.allGroups.get()).toBe(true);
  });

  it("stays off for this launch when the phone can't forget the choice", async () => {
    const storage = memoryStorage({ "two42.allGroups": "1" });
    storage.removeItem = jest.fn(async () => {
      throw new Error("keychain locked");
    });
    const store = createActiveGroupStore(storage);
    store.showAll(false);
    await store.resolve(["g1", "g2"]);
    expect(store.allGroups.get()).toBe(false);
  });
});
