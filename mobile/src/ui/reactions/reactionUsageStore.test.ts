import type { KeyValueStorage } from "@/groups/activeGroup";
import { logWarn } from "@/log";

import { createReactionUsage } from "./reactionUsageStore";

const DEFAULTS = ["❤️", "👍", "😂", "🙏", "😮", "😢"];

function memory(initial: Record<string, string> = {}): KeyValueStorage & { values: Record<string, string> } {
  const values = { ...initial };
  return {
    values,
    getItem: async (key) => values[key] ?? null,
    setItem: async (key, value) => {
      values[key] = value;
    },
    removeItem: async (key) => {
      delete values[key];
    },
  };
}

/** A clock that moves on with each reading. */
function clock() {
  let at = 1000;
  return () => (at += 1);
}

beforeEach(() => jest.clearAllMocks());

describe("most-used emoji kept on the phone", () => {
  it("offers the defaults until the person reacts", async () => {
    const usage = createReactionUsage(memory());
    expect(usage.held("ann")).toBeNull();
    expect(await usage.load("ann")).toEqual(DEFAULTS);
    expect(usage.held("ann")).toEqual(DEFAULTS);
  });

  it("moves what the person uses into their row, most used first, after a relaunch too", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await usage.record("ann", "🎉");
    await usage.record("ann", "🔥");
    await usage.record("ann", "🔥");
    expect(await usage.load("ann")).toEqual(["🔥", "🎉", "❤️", "👍", "😂", "🙏"]);
    expect(await createReactionUsage(storage).load("ann")).toEqual(["🔥", "🎉", "❤️", "👍", "😂", "🙏"]);
  });

  it("keeps each person's own, so two people on one phone don't mix", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await usage.record("ann", "🎉");
    expect(await usage.load("ben")).toEqual(DEFAULTS);
    expect(Object.keys(storage.values)).toEqual(["two42.reactions.ann"]);
  });

  it("does not lose a count when two reactions are saved at once", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await Promise.all([usage.record("ann", "🎉"), usage.record("ann", "🎉"), usage.record("ann", "🔥")]);
    expect(JSON.parse(storage.values["two42.reactions.ann"]).map((use: unknown[]) => use.slice(0, 2))).toEqual([
      ["🎉", 2],
      ["🔥", 1],
    ]);
  });

  it("falls back to the defaults when what is saved can't be read", async () => {
    expect(await createReactionUsage(memory({ "two42.reactions.ann": "{not json" })).load("ann")).toEqual(DEFAULTS);
    expect(await createReactionUsage(memory({ "two42.reactions.ann": '{"🎉":3}' })).load("ann")).toEqual(DEFAULTS);
  });

  it("falls back to the defaults, and still counts this launch, when the phone's storage fails", async () => {
    const failing: KeyValueStorage = {
      getItem: () => Promise.reject(new Error("locked")),
      setItem: () => Promise.reject(new Error("locked")),
      removeItem: () => Promise.reject(new Error("locked")),
    };
    const usage = createReactionUsage(failing, clock());
    expect(await usage.load("ann")).toEqual(DEFAULTS);
    await usage.record("ann", "🎉");
    expect((await usage.load("ann"))[0]).toBe("🎉");
    await expect(usage.forget("ann")).resolves.toBeUndefined();
    expect(logWarn).toHaveBeenCalledWith(expect.any(String), expect.any(Error), { route: "/reactions" });
  });

  it("forgets one person and leaves the other", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await usage.record("ann", "🎉");
    await usage.record("ben", "🔥");
    await usage.forget("ann");
    expect(await usage.load("ann")).toEqual(DEFAULTS);
    expect((await usage.load("ben"))[0]).toBe("🔥");
    expect(Object.keys(storage.values)).toEqual(["two42.reactions.ben"]);
  });

  it("does not bring a forgotten row back from a read that was still pending", async () => {
    const storage = memory({ "two42.reactions.ann": JSON.stringify([["🎉", 3, 1000]]) });
    let release = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const getItem = storage.getItem;
    storage.getItem = async (key) => {
      const value = await getItem(key);
      await waiting;
      return value;
    };
    const usage = createReactionUsage(storage, clock());
    const loading = usage.load("ann");
    await usage.forget("ann");
    release();
    expect(await loading).toEqual(DEFAULTS);
    expect(usage.held("ann")).toEqual(DEFAULTS);
  });

  it("keeps nothing for a forgotten person from a reaction that finishes saving afterwards", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await usage.record("ann", "🎉");
    await usage.forget("ann");
    await usage.record("ann", "🔥");
    await usage.setSkinTone("ann", 4);
    expect(storage.values).toEqual({});
    expect(usage.held("ann")).toEqual(DEFAULTS);
    expect(usage.heldSkinTone("ann")).toBe(0);
  });
});

describe("the skin tone kept on the phone", () => {
  it("is the default until the person chooses one, and keeps their choice after a relaunch", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage);
    expect(usage.heldSkinTone("ann")).toBeNull();
    expect(await usage.skinTone("ann")).toBe(0);
    await usage.setSkinTone("ann", 3);
    expect(usage.heldSkinTone("ann")).toBe(3);
    expect(await createReactionUsage(storage).skinTone("ann")).toBe(3);
    expect(await createReactionUsage(storage).skinTone("ben")).toBe(0);
  });

  it("falls back to the default when what is saved can't be read", async () => {
    const key = "two42.reactions.skinTone.ann";
    for (const raw of ["9", "medium", "{}"]) expect(await createReactionUsage(memory({ [key]: raw })).skinTone("ann")).toBe(0);
    const failing: KeyValueStorage = { ...memory(), getItem: () => Promise.reject(new Error("locked")) };
    expect(await createReactionUsage(failing).skinTone("ann")).toBe(0);
    expect(logWarn).toHaveBeenCalledWith(expect.any(String), expect.any(Error), { route: "/reactions" });
  });

  it("is forgotten with the person's most-used emoji", async () => {
    const storage = memory();
    const usage = createReactionUsage(storage, clock());
    await usage.record("ann", "🎉");
    await usage.setSkinTone("ann", 5);
    await usage.forget("ann");
    expect(storage.values).toEqual({});
    expect(await usage.skinTone("ann")).toBe(0);
  });
});
