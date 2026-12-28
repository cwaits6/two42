import { AppState, type AppStateStatus } from "react-native";

import type { AuthEvent } from "@/auth/session";
import { backend, session, signInId } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

type Listener = (event: AuthEvent, session: { user: { id: string } } | null) => void;
const mockAuth = { listener: null as Listener | null };
const mockSaved = { sessionId: "s1" };

jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), DEMO_MODE: false }));
jest.mock("@/data/supabaseClient", () => ({
  createSupabaseClient: () => ({}),
  savedSession: async () => ({ userId: "ann", sessionId: mockSaved.sessionId }),
}));
jest.mock("@/demo/backend", () => ({ createDemoBackend: jest.fn() }));
jest.mock("@/data/supabaseBackend", () => ({
  createSupabaseBackend: () => ({
    auth: {
      onAuthStateChange: (listener: Listener) => {
        mockAuth.listener = listener;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      getSession: async () => ({ data: { session: { user: { id: "ann" } } }, error: null }),
      signOut: jest.fn(async () => ({ error: null })),
    },
    leaveMessages: jest.fn(async () => undefined),
    forgetMessages: jest.fn(async () => undefined),
    sweepMessages: jest.fn(async () => undefined),
    webSignInUrl: jest.fn(),
    passkeys: { signIn: jest.fn(async () => ({ ok: true })), forgetSignIn: jest.fn() },
  }),
}));
jest.mock("@/push/devices", () => ({ createPushDevices: () => null }));
jest.mock("@/push/notifications", () => ({
  forgetThisDevice: jest.fn(async () => undefined),
  resumeRegistration: jest.fn(),
  unregisterThisDevice: jest.fn(async () => true),
}));
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("@/ui/sharedFiles", () => ({ forgetSharedFiles: jest.fn() }));

jest.mock("react-native/Libraries/AppState/AppState", () => {
  const runs: ((state: AppStateStatus) => void)[] = [];
  return {
    __esModule: true,
    default: {
      currentState: "active",
      addEventListener: (type: string, run: (state: AppStateStatus) => void) => {
        if (type === "change") runs.push(run);
        return { remove: () => undefined };
      },
      moveTo: (state: AppStateStatus) => runs.forEach((run) => run(state)),
    },
  };
});

const moveTo = (state: AppStateStatus) => (AppState as unknown as { moveTo(state: AppStateStatus): void }).moveTo(state);
const leave = jest.mocked(backend.leaveMessages);
const forget = jest.mocked(backend.forgetMessages);
const sweep = jest.mocked(backend.sweepMessages);
const signedOut = jest.mocked(backend.auth.signOut);

beforeAll(async () => void (await session.start()));

beforeEach(() => {
  mockAuth.listener!("SIGNED_IN", { user: { id: "ann" } });
  jest.clearAllMocks();
});

describe("a person's messages, as the app wires them", () => {
  it.each([
    ["keeps them unless asked", undefined, "keep"],
    ["keeps them when the choice is off", { deleteMessages: false }, "keep"],
    ["deletes them when the choice is on", { deleteMessages: true }, "delete"],
  ] as const)("signing out %s, while still signed in", async (_, options, how) => {
    await session.signOut(options);
    expect(leave.mock.calls).toEqual([["ann", how]]);
    expect(forget).not.toHaveBeenCalled();
    expect(leave.mock.invocationCallOrder[0]).toBeLessThan(signedOut.mock.invocationCallOrder[0]);
  });

  it("deletes them with a deleted account", async () => {
    await session.forgetHere();
    expect(forget.mock.calls).toEqual([["ann"]]);
    expect(leave).not.toHaveBeenCalled();
  });

  it("drops what a passkey sign-in left in memory once the person is signed out", () => {
    mockAuth.listener!("SIGNED_OUT", null);
    expect(backend.passkeys.forgetSignIn).toHaveBeenCalled();
  });

  it("looks for a sign-in that ended on each change of session and each return to the front", () => {
    mockAuth.listener!("SIGNED_OUT", null);
    expect(sweep).toHaveBeenCalledTimes(1);
    moveTo("background");
    expect(sweep).toHaveBeenCalledTimes(1);
    moveTo("active");
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it("looks for one on launch", () => {
    jest.isolateModules(() => {
      // Signed out from the start: nothing changes later to make it look.
      const { createStore } = jest.requireActual("@/shared/store");
      jest.doMock("@/auth/session", () => ({ createSessionStore: () => createStore({ status: "signedOut" }) }));
      const fresh = jest.requireActual("@/services") as { backend: typeof backend };
      expect(fresh.backend.sweepMessages).toHaveBeenCalledTimes(1);
    });
  });

  it("knows the new sign-in a password change makes for the same person", async () => {
    mockSaved.sessionId = "s2";
    mockAuth.listener!("SIGNED_IN", { user: { id: "ann" } });
    await new Promise((resolve) => setImmediate(resolve));
    expect(signInId.get()).toBe("s2");
  });
});

it("empties the page memory when the app's own session signs out, so the next person finds nothing", () => {
  pageMemory.set("signInEmail []", "maya@example.test", pageMemory.generation());
  expect(pageMemory.size()).toBe(1);
  mockAuth.listener!("SIGNED_OUT", null);
  expect(pageMemory.size()).toBe(0);
});
