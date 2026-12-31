import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import type { PushDevices, PushOutcome } from "./devices";
import { forgetThisDevice, registerIfAllowed, resumeRegistration, syncRegistration, unregisterThisDevice } from "./notifications";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
}));
jest.mock("expo-device", () => ({ isDevice: true }));
jest.mock("expo-constants", () => ({ expoConfig: {} }));

const store = SecureStore as jest.Mocked<typeof SecureStore>;
const notifications = Notifications as jest.Mocked<typeof Notifications>;
const constants = Constants as { expoConfig: unknown };

function devices(outcome: PushOutcome): PushDevices & { unregister: jest.Mock } {
  return { unregister: jest.fn(async () => outcome) } as unknown as PushDevices & { unregister: jest.Mock };
}

beforeEach(() => {
  jest.clearAllMocks();
  resumeRegistration();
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

  it("has nothing to stop in the demo build, even when the saved token can't be read", async () => {
    store.getItemAsync.mockRejectedValue(new Error("no keychain"));
    await expect(unregisterThisDevice(null)).resolves.toBe(true);
  });
});

describe("syncRegistration", () => {
  const phone = () =>
    ({
      register: jest.fn(async () => "ok"),
      pause: jest.fn(async () => "ok"),
      unregister: jest.fn(async () => "ok"),
    }) as unknown as PushDevices & { register: jest.Mock; pause: jest.Mock };
  const allow = (status: string) =>
    notifications.getPermissionsAsync.mockResolvedValue({ status } as Notifications.NotificationPermissionsStatus);

  beforeEach(() => {
    constants.expoConfig = { extra: { eas: { projectId: "project-1" } } };
    notifications.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: "ExponentPushToken[abc]" });
  });

  it("registers the phone while notifications are allowed, which ends a pause", async () => {
    allow("granted");
    const push = phone();
    await expect(syncRegistration(push)).resolves.toBe("ok");
    expect(push.register).toHaveBeenCalledWith("ExponentPushToken[abc]", "ios");
    expect(push.pause).not.toHaveBeenCalled();
  });

  it("pauses the phone once notifications are off, and keeps its token for when they are on again", async () => {
    allow("denied");
    const push = phone();
    await expect(syncRegistration(push)).resolves.toBe("off");
    expect(push.pause).toHaveBeenCalledWith("ExponentPushToken[abc]");
    expect(push.register).not.toHaveBeenCalled();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("registers again when notifications are allowed while the pause is on its way", async () => {
    allow("denied");
    const push = phone();
    jest.mocked(push.pause).mockImplementationOnce(async () => {
      allow("granted");
      return "ok";
    });
    await expect(syncRegistration(push)).resolves.toBe("ok");
    expect(push.register).toHaveBeenCalledWith("ExponentPushToken[abc]", "ios");
  });

  it("asks the phone nothing in a build with no push devices", async () => {
    await expect(syncRegistration(null)).resolves.toBe("off");
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(store.getItemAsync).not.toHaveBeenCalled();
  });

  it("has nothing to pause on a phone that never registered, or once sign-out has begun", async () => {
    allow("denied");
    const push = phone();
    store.getItemAsync.mockResolvedValueOnce(null);
    await expect(syncRegistration(push)).resolves.toBe("off");
    await unregisterThisDevice(push);
    await expect(syncRegistration(push)).resolves.toBe("off");
    expect(push.pause).not.toHaveBeenCalled();
  });
});

describe("registerIfAllowed", () => {
  function registering(outcome: PushOutcome): PushDevices & { register: jest.Mock } {
    return { register: jest.fn(async () => outcome) } as unknown as PushDevices & { register: jest.Mock };
  }

  function allow(status: "granted" | "denied") {
    notifications.getPermissionsAsync.mockResolvedValue({ status } as Notifications.NotificationPermissionsStatus);
  }

  beforeEach(() => {
    constants.expoConfig = { extra: { eas: { projectId: "project-1" } } };
    notifications.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: "ExponentPushToken[new]" });
  });

  it("saves the token before registering it, so a later sign-out can stop pushes to this phone", async () => {
    allow("granted");
    const push = registering("ok");
    push.register.mockImplementation(async () => {
      expect(store.setItemAsync).toHaveBeenCalledWith("two42.pushToken", "ExponentPushToken[new]");
      return "ok";
    });
    await expect(registerIfAllowed(push)).resolves.toBe("ok");
    expect(notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: "project-1" });
    expect(push.register).toHaveBeenCalledWith("ExponentPushToken[new]", "ios");
  });

  it("keeps the saved token when the server can't take it", async () => {
    allow("granted");
    await expect(registerIfAllowed(registering("unavailable"))).resolves.toBe("unavailable");
    expect(store.setItemAsync).toHaveBeenCalledWith("two42.pushToken", "ExponentPushToken[new]");
  });

  it("does nothing when the member hasn't allowed notifications", async () => {
    allow("denied");
    const push = registering("ok");
    await expect(registerIfAllowed(push)).resolves.toBe("off");
    expect(notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(push.register).not.toHaveBeenCalled();
  });

  it("does nothing when the build has no EAS project id", async () => {
    allow("granted");
    constants.expoConfig = {};
    const push = registering("ok");
    await expect(registerIfAllowed(push)).resolves.toBe("off");
    expect(store.setItemAsync).not.toHaveBeenCalled();
    expect(push.register).not.toHaveBeenCalled();
  });

  it("finishes a registration already running before sign-out stops this phone", async () => {
    allow("granted");
    store.getItemAsync.mockResolvedValue(null);
    store.setItemAsync.mockImplementation(async () => {
      store.getItemAsync.mockResolvedValue("ExponentPushToken[new]");
    });
    const order: string[] = [];
    let answer: (outcome: PushOutcome) => void = () => {};
    const push = {
      register: jest.fn(() => new Promise<PushOutcome>((resolve) => (answer = resolve))),
      unregister: jest.fn(async () => {
        order.push("unregister");
        return "ok" as PushOutcome;
      }),
    } as unknown as PushDevices;
    const registration = registerIfAllowed(push).then((outcome) => order.push("register") && outcome);
    await new Promise((resolve) => setImmediate(resolve));
    const stopped = unregisterThisDevice(push);
    await new Promise((resolve) => setImmediate(resolve));
    expect(push.unregister).not.toHaveBeenCalled();
    answer("ok");
    await expect(stopped).resolves.toBe(true);
    await registration;
    expect(order).toEqual(["register", "unregister"]);
    expect(push.unregister).toHaveBeenCalledWith("ExponentPushToken[new]");
  });

  it("gives up on a push token the system never returns, so sign-out isn't left waiting", async () => {
    jest.useFakeTimers();
    try {
      allow("granted");
      notifications.getExpoPushTokenAsync.mockReturnValue(new Promise(() => {}));
      const push = { ...registering("ok"), unregister: jest.fn(async () => "ok" as PushOutcome) } as unknown as PushDevices & {
        register: jest.Mock;
      };
      const registration = registerIfAllowed(push);
      await jest.advanceTimersByTimeAsync(15_000);
      await expect(registration).resolves.toBe("off");
      expect(store.setItemAsync).not.toHaveBeenCalled();
      expect(push.register).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("starts no registration once sign-out has begun, until the member is signed out", async () => {
    allow("granted");
    const push = { ...registering("ok"), unregister: jest.fn(async () => "ok" as PushOutcome) } as unknown as PushDevices & {
      register: jest.Mock;
    };
    await unregisterThisDevice(push);
    await expect(registerIfAllowed(push)).resolves.toBe("off");
    expect(push.register).not.toHaveBeenCalled();
    resumeRegistration();
    await expect(registerIfAllowed(push)).resolves.toBe("ok");
  });

  it("forgets this phone's token without waiting on a server registration that never answers", async () => {
    allow("granted");
    const order: string[] = [];
    store.setItemAsync.mockImplementation(async () => {
      order.push("saved");
    });
    store.deleteItemAsync.mockImplementation(async () => {
      order.push("forgotten");
    });
    const push = { register: jest.fn(() => new Promise<PushOutcome>(() => {})) } as unknown as PushDevices;
    void registerIfAllowed(push);
    await new Promise((resolve) => setImmediate(resolve));
    expect(push.register).toHaveBeenCalled();
    await expect(forgetThisDevice()).resolves.toBeUndefined();
    expect(order).toEqual(["saved", "forgotten"]);
    await expect(registerIfAllowed(push)).resolves.toBe("off");
  });
});
