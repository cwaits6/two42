import { createActiveGroupStore, type KeyValueStorage } from "./activeGroup";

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
    await store.select("g2");
    expect(await store.resolve(["g1", "g2"])).toBe("g2");
    expect(storage.values.get("two42.activeGroup")).toBe("g2");
  });

  it("notifies listeners on a switch and forgets the group on clear", async () => {
    const storage = memoryStorage();
    const store = createActiveGroupStore(storage);
    const listener = jest.fn();
    store.subscribe(listener);
    await store.select("g3");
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
    await store.select("g1");
    expect(store.get()).toBe("g1");
  });
});
