import * as SecureStore from "expo-secure-store";

import type { PushDevices, PushOutcome } from "./devices";
import { unregisterThisDevice } from "./notifications";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-notifications", () => ({ setNotificationHandler: jest.fn() }));
jest.mock("expo-device", () => ({ isDevice: true }));
jest.mock("expo-constants", () => ({ expoConfig: {} }));

const store = SecureStore as jest.Mocked<typeof SecureStore>;

function devices(outcome: PushOutcome): PushDevices & { unregister: jest.Mock } {
  return { unregister: jest.fn(async () => outcome) } as unknown as PushDevices & { unregister: jest.Mock };
}

beforeEach(() => {
  jest.clearAllMocks();
  store.getItemAsync.mockResolvedValue("ExponentPushToken[abc]");
});

describe("unregisterThisDevice", () => {
  it("keeps the token and reports false when the server refuses, so the next sign-out retries", async () => {
    const push = devices("failed");
    await expect(unregisterThisDevice(push)).resolves.toBe(false);
    expect(push.unregister).toHaveBeenCalledWith("ExponentPushToken[abc]");
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });

  it.each<PushOutcome>(["ok", "unavailable"])("forgets the token when the server answers %s", async (outcome) => {
    const push = devices(outcome);
    await expect(unregisterThisDevice(push)).resolves.toBe(true);
    expect(store.deleteItemAsync).toHaveBeenCalledWith("two42.pushToken");
  });

  it("has nothing to stop when this phone never registered", async () => {
    store.getItemAsync.mockResolvedValue(null);
    const push = devices("failed");
    await expect(unregisterThisDevice(push)).resolves.toBe(true);
    expect(push.unregister).not.toHaveBeenCalled();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });
});
