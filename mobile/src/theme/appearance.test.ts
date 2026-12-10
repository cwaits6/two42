import type { KeyValueStorage } from "@/groups/activeGroup";

import { APPEARANCES, createAppearanceStore, type InterfaceStyle } from "./appearance";

const KEY = "two42.appearance";

function phone(saved: Record<string, string> = {}) {
  const kept = new Map(Object.entries(saved));
  const storage: jest.Mocked<KeyValueStorage> = {
    getItem: jest.fn(async (key) => kept.get(key) ?? null),
    setItem: jest.fn(async (key, value) => void kept.set(key, value)),
    removeItem: jest.fn(async (key) => void kept.delete(key)),
  };
  const applied: InterfaceStyle[] = [];
  /** The app opened again on the same phone. */
  const open = () => createAppearanceStore(storage, (style) => applied.push(style));
  return { storage, kept, applied, open };
}

it("offers System, Light and Dark", () => {
  expect(APPEARANCES.map((a) => a.label)).toEqual(["System", "Light", "Dark"]);
});

it("is System on a phone with nothing saved, and leaves the phone's setting in charge", async () => {
  const { applied, open } = phone();
  const store = open();
  await store.start();
  expect(store.get()).toBe("system");
  expect(applied).toEqual([]);
});

it.each(["light", "dark"] as const)("applies %s to the whole app at once and saves it", async (choice) => {
  const { applied, kept, open } = phone();
  const store = open();
  await store.start();
  const done = store.choose(choice);
  expect(applied).toEqual([choice]);
  expect(store.get()).toBe(choice);
  await done;
  expect(kept.get(KEY)).toBe(choice);
});

it("is still in place after the app is closed and opened again", async () => {
  const { applied, open } = phone();
  await open().choose("dark");
  applied.length = 0;

  const reopened = open();
  await reopened.start();
  expect(reopened.get()).toBe("dark");
  expect(applied).toEqual(["dark"]);
});

it("hands the app back to the phone's setting when System is chosen", async () => {
  const { applied, kept, open } = phone({ [KEY]: "dark" });
  const store = open();
  await store.start();
  await store.choose("system");
  expect(applied).toEqual(["dark", "unspecified"]);
  expect(kept.has(KEY)).toBe(false);

  const reopened = open();
  await reopened.start();
  expect(reopened.get()).toBe("system");
});

it("tells the screens that show the choice when it changes", async () => {
  const store = phone().open();
  const listener = jest.fn();
  store.subscribe(listener);
  await store.choose("light");
  expect(listener).toHaveBeenCalledTimes(1);
});

it("reads anything else saved as System", async () => {
  const { applied, open } = phone({ [KEY]: "sepia" });
  const store = open();
  await store.start();
  expect(store.get()).toBe("system");
  expect(applied).toEqual([]);
});

it("stays System when the saved choice cannot be read", async () => {
  const { storage, applied, open } = phone({ [KEY]: "dark" });
  storage.getItem.mockRejectedValueOnce(new Error("keychain locked"));
  const store = open();
  await expect(store.start()).resolves.toBeUndefined();
  expect(store.get()).toBe("system");
  expect(applied).toEqual([]);
});

it("keeps a choice for this visit when it cannot be saved", async () => {
  const { storage, applied, open } = phone();
  storage.setItem.mockRejectedValueOnce(new Error("keychain locked"));
  const store = open();
  await expect(store.choose("dark")).resolves.toBeUndefined();
  expect(store.get()).toBe("dark");
  expect(applied).toEqual(["dark"]);
});

it("keeps a choice made while the saved one was still being read", async () => {
  const { storage, applied, open } = phone();
  let finishRead: (value: string | null) => void = () => {};
  storage.getItem.mockReturnValueOnce(new Promise((resolve) => (finishRead = resolve)));
  const store = open();
  const started = store.start();
  await store.choose("light");
  finishRead("dark");
  await started;
  expect(store.get()).toBe("light");
  expect(applied).toEqual(["light"]);
});
