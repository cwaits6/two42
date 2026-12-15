import * as SecureStore from "expo-secure-store";

import { deleteState, loadState, saveState } from "./secureState";

const mockItems = new Map<string, string>();
let mockFailOn: string | null = null;
let mockFailDeleteOn: string | null = null;
let mockWritesBeforeFailure: number | null = null;

jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 7,
  getItemAsync: jest.fn(async (key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (mockFailOn !== null && key.includes(mockFailOn)) throw new Error("keychain write failed");
    if (mockWritesBeforeFailure !== null && mockWritesBeforeFailure-- === 0) throw new Error("keychain write failed");
    mockItems.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    if (mockFailDeleteOn !== null && key.includes(mockFailDeleteOn)) throw new Error("keychain delete failed");
    mockItems.delete(key);
  }),
}));

const state = (length: number, seed: number) => Uint8Array.from({ length }, (_, i) => (i * seed + 3) & 255);

beforeEach(() => {
  mockItems.clear();
  mockFailOn = null;
  mockFailDeleteOn = null;
  mockWritesBeforeFailure = null;
  jest.clearAllMocks();
});

it("saves a state in small keychain items and reads it back", async () => {
  const saved = state(60_000, 31);
  await saveState("member", saved);
  expect(await loadState("member")).toEqual(saved);
  // 60,000 bytes are 80,000 base64 characters: 45 pieces and the manifest.
  expect(mockItems.size).toBe(46);
  for (const value of mockItems.values()) expect(value.length).toBeLessThanOrEqual(1800);
});

it("keeps every item on this device only, readable after the first unlock", async () => {
  await saveState("member", state(10, 5));
  await loadState("member");
  await deleteState("member");
  const calls = [
    ...jest.mocked(SecureStore.setItemAsync).mock.calls.map((call) => call[2]),
    ...jest.mocked(SecureStore.getItemAsync).mock.calls.map((call) => call[1]),
    ...jest.mocked(SecureStore.deleteItemAsync).mock.calls.map((call) => call[1]),
  ];
  expect(calls.length).toBeGreaterThan(0);
  for (const options of calls) {
    expect(options).toEqual({ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  }
});

it("replaces a state and leaves none of the old pieces", async () => {
  await saveState("member", state(9_000, 31));
  const smaller = state(100, 17);
  await saveState("member", smaller);
  expect(await loadState("member")).toEqual(smaller);
  expect(mockItems.size).toBe(2);
});

it("still reads the state saved before a save that was cut short", async () => {
  const first = state(5_000, 31);
  await saveState("member", first);
  mockFailOn = ".1.2";
  await expect(saveState("member", state(9_000, 17))).rejects.toThrow("keychain write failed");
  mockFailOn = null;
  expect(await loadState("member")).toEqual(first);

  const third = state(7_000, 5);
  await saveState("member", third);
  expect(await loadState("member")).toEqual(third);
});

it("rejects a save when any write up to the one that makes it current is refused, and keeps the state before it", async () => {
  const first = state(100, 31);
  // A replacing save of one piece writes the manifest, the piece, then the manifest that makes it current.
  for (const refused of [0, 1, 2]) {
    mockItems.clear();
    await saveState("member", first);
    mockWritesBeforeFailure = refused;
    await expect(saveState("member", state(100, 17))).rejects.toThrow("keychain write failed");
    expect(mockWritesBeforeFailure).toBe(-1);
    mockWritesBeforeFailure = null;
    expect(await loadState("member")).toEqual(first);
  }
});

it("leaves nothing behind after a save that was cut short", async () => {
  await saveState("member", state(100, 31));
  mockFailOn = ".1.5";
  await expect(saveState("member", state(9_000, 17))).rejects.toThrow("keychain write failed");
  mockFailOn = null;

  const shorter = state(100, 5);
  await saveState("member", shorter);
  expect(await loadState("member")).toEqual(shorter);
  expect(mockItems.size).toBe(2);
});

it("deletes the pieces of a save that was cut short", async () => {
  mockFailOn = ".0.3";
  await expect(saveState("member", state(9_000, 17))).rejects.toThrow("keychain write failed");
  mockFailOn = null;
  await deleteState("member");
  expect(mockItems.size).toBe(0);

  await saveState("member", state(100, 31));
  mockFailOn = ".1.3";
  await expect(saveState("member", state(9_000, 17))).rejects.toThrow("keychain write failed");
  mockFailOn = null;
  await deleteState("member");
  expect(mockItems.size).toBe(0);
});

it("finishes a delete that was cut short when it is tried again", async () => {
  await saveState("member", state(100, 31));
  await saveState("member", state(9_000, 17));
  mockFailDeleteOn = ".1.3";
  await expect(deleteState("member")).rejects.toThrow("keychain delete failed");
  mockFailDeleteOn = null;
  expect(mockItems.size).toBeGreaterThan(0);
  expect(await loadState("member")).toBeNull();

  await deleteState("member");
  expect(mockItems.size).toBe(0);
});

it("deletes a replaced state whose clean-up was cut short", async () => {
  await saveState("member", state(5_000, 31));
  const second = state(100, 17);
  mockFailDeleteOn = ".0.1";
  await expect(saveState("member", second)).rejects.toThrow("keychain delete failed");
  mockFailDeleteOn = null;
  expect(await loadState("member")).toEqual(second);

  await deleteState("member");
  expect(mockItems.size).toBe(0);
});

it("finishes deleting an unfinished save after the delete was itself cut short", async () => {
  mockFailOn = ".0.3";
  await expect(saveState("member", state(9_000, 17))).rejects.toThrow("keychain write failed");
  mockFailOn = null;
  mockFailDeleteOn = ".0.1";
  await expect(deleteState("member")).rejects.toThrow("keychain delete failed");
  mockFailDeleteOn = null;

  await deleteState("member");
  expect(mockItems.size).toBe(0);
});

it("runs calls for one name one at a time", async () => {
  const first = state(9_000, 31);
  const second = state(5_000, 17);
  const third = state(7_000, 5);
  const saves = [saveState("member", first), saveState("member", second)];
  const between = loadState("member");
  const last = saveState("member", third);
  await Promise.all([...saves, last]);
  expect(await between).toEqual(second);
  expect(await loadState("member")).toEqual(third);
  // Seven thousand bytes are 9,336 base64 characters: six pieces and the manifest.
  expect(mockItems.size).toBe(7);

  await Promise.all([saveState("member", first), deleteState("member")]);
  expect(mockItems.size).toBe(0);
});

it("carries on after a call that failed", async () => {
  mockFailOn = ".0.0";
  const failed = saveState("member", state(100, 31));
  const read = loadState("member");
  await expect(failed).rejects.toThrow("keychain write failed");
  expect(await read).toBeNull();
});

it("reads nothing when no state is saved or a piece is missing", async () => {
  expect(await loadState("member")).toBeNull();
  await saveState("member", state(5_000, 31));
  mockItems.delete("mls.member.0.1");
  expect(await loadState("member")).toBeNull();
});

it("keeps two names apart and deletes only the one named", async () => {
  await saveState("one", state(50, 3));
  await saveState("two", state(50, 9));
  await deleteState("one");
  expect(await loadState("one")).toBeNull();
  expect(await loadState("two")).toEqual(state(50, 9));
  expect([...mockItems.keys()].every((key) => key.startsWith("mls.two."))).toBe(true);
});

it("refuses to save, read or delete a state whose manifest is unreadable, and touches none of its pieces", async () => {
  for (const manifest of ["{not json", "null", "[]", '{"current":{"generation":-1,"pieces":2},"stale":[]}']) {
    mockItems.clear();
    await saveState("member", state(5_000, 31));
    mockItems.set("mls.member.manifest", manifest);
    const before = new Map(mockItems);
    await expect(deleteState("member")).rejects.toThrow("unreadable manifest");
    await expect(saveState("member", state(100, 17))).rejects.toThrow("unreadable manifest");
    await expect(loadState("member")).rejects.toThrow("unreadable manifest");
    expect(mockItems).toEqual(before);
  }
});

it("saves an empty state", async () => {
  await saveState("member", new Uint8Array());
  expect(await loadState("member")).toEqual(new Uint8Array());
});

it("refuses a name that could reach another item", async () => {
  await expect(saveState("a.b", state(1, 1))).rejects.toThrow();
  await expect(loadState("")).rejects.toThrow();
});
