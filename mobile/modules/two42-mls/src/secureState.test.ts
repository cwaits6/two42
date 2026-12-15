import * as SecureStore from "expo-secure-store";

import { deleteState, loadState, saveState } from "./secureState";

const mockItems = new Map<string, string>();
let mockFailOn: string | null = null;

jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 7,
  getItemAsync: jest.fn(async (key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (mockFailOn !== null && key.includes(mockFailOn)) throw new Error("keychain write failed");
    mockItems.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockItems.delete(key);
  }),
}));

const state = (length: number, seed: number) => Uint8Array.from({ length }, (_, i) => (i * seed + 3) & 255);

beforeEach(() => {
  mockItems.clear();
  mockFailOn = null;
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

it("saves an empty state", async () => {
  await saveState("member", new Uint8Array());
  expect(await loadState("member")).toEqual(new Uint8Array());
});

it("refuses a name that could reach another item", async () => {
  await expect(saveState("a.b", state(1, 1))).rejects.toThrow();
  await expect(loadState("")).rejects.toThrow();
});
