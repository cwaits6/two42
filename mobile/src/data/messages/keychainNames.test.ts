import { deleteState, loadState, saveState } from "../../../modules/two42-mls/src/secureState";

import { backupKeyIdName, backupKeyName } from "./backup";
import { storeKeyName } from "./device";

const mockItems = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 7,
  getItemAsync: jest.fn(async (key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockItems.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockItems.delete(key)),
}));

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const NAMES: [string, (profileId: string) => string][] = [
  ["the store key", storeKeyName],
  ["the Messages key", backupKeyName],
  ["the Messages key's id", backupKeyIdName],
];

beforeEach(() => mockItems.clear());

it.each(NAMES)("the phone's keychain takes the name of %s", async (_, nameOf) => {
  const bytes = new Uint8Array([1, 2, 3]);
  await saveState(nameOf(ANN), bytes);
  await expect(loadState(nameOf(ANN))).resolves.toEqual(bytes);
  await deleteState(nameOf(ANN));
  await expect(loadState(nameOf(ANN))).resolves.toBeNull();
  expect(mockItems.size).toBe(0);
});

it("keeps each name's bytes, and each person's, apart", async () => {
  const names = [ANN, BEN].flatMap((id) => NAMES.map(([, nameOf]) => nameOf(id)));
  for (const [i, name] of names.entries()) await saveState(name, new Uint8Array([i]));
  await deleteState(names[1]);
  for (const [i, name] of names.entries()) {
    await expect(loadState(name)).resolves.toEqual(i === 1 ? null : new Uint8Array([i]));
  }
});
