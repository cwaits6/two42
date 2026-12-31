import type { SupabaseClient } from "@supabase/supabase-js";

import { dismissDelivered } from "@/push/delivered";

import { PASSKEY_SALT } from "./passkey";
import { createPhonePasskeys, createSupabaseMessages } from "./supabase";
import { fakePasskeys } from "./testPasskeys";
import { fakeChurch, phone } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const mockPhone: { current: ReturnType<typeof phone> | null; passkeys: ReturnType<typeof fakePasskeys> | null } = { current: null, passkeys: null };
/** The server's answers to the client that has no sign-in. */
const mockSignedOut = { rpc: jest.fn() };

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));
jest.mock("@/config", () => ({ ...jest.requireActual("@/config"), API_URL: "https://app.two42.io" }));
jest.mock("@/push/delivered", () => ({ dismissDelivered: jest.fn(async () => {}) }));
jest.mock("@/push/messageShare", () => ({ createMessageShare: () => null }));
jest.mock("expo-crypto", () => ({
  getRandomBytes: (count: number) => new Uint8Array(count).fill(5),
  randomUUID: () => jest.requireActual("node:crypto").randomUUID(),
}));
jest.mock("./photosNative", () => ({ nativePhotoDeps: () => null }));
jest.mock("./server", () => ({ ...jest.requireActual("./server"), createMessagesServer: () => mockPhone.current!.server }));
jest.mock("./devMls", () => ({ messagesMls: () => mockPhone.current!.mls }));
jest.mock("@/data/supabaseClient", () => ({
  savedSession: async () => mockPhone.current!.saved.value,
  createSignedOutClient: () => mockSignedOut,
}));
jest.mock("../../../modules/two42-lock", () => ({
  get nativeLock() {
    return mockPhone.current!.lock.native;
  },
}));
jest.mock("../../../modules/two42-mls", () => ({}));
jest.mock("../../../modules/two42-files", () => ({
  get messagesFolder() {
    return mockPhone.current!.folder;
  },
}));
jest.mock("../../../modules/two42-credentials", () => ({
  get credentials() {
    return mockPhone.passkeys!.native;
  },
}));

beforeEach(() => {
  jest.mocked(dismissDelivered).mockClear();
  mockSignedOut.rpc.mockReset();
});

/** Ann's phone with Messages set up, through the app's own connections. */
async function annsPhone() {
  const ann = (mockPhone.current = phone(fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } }), ANN, 1));
  mockPhone.passkeys = fakePasskeys();
  const client = { rpc: jest.fn() };
  const signedIn = client as unknown as SupabaseClient;
  const messages = createSupabaseMessages(signedIn, createPhonePasskeys(signedIn));
  await expect(messages.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
  return { ann, client, messages };
}

it("the app makes and uses passkeys through the phone, the web app's host and the signed-in client", async () => {
  const church = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } });
  const f = (mockPhone.passkeys = fakePasskeys());
  const client = { auth: { passkey: f.auth } } as unknown as SupabaseClient;

  const ann = (mockPhone.current = phone(church, ANN, 1));
  const messages = createSupabaseMessages(client, createPhonePasskeys(client));
  await expect(messages.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
  await expect(messages.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: true });
  expect(f.auth.startRegistration).toHaveBeenCalledTimes(1);
  expect(f.native.createPasskey).toHaveBeenCalledWith("app.two42.io", expect.any(String), expect.any(String), expect.any(String), PASSKEY_SALT, [], true);
  expect(f.auth.verifyRegistration).toHaveBeenCalledTimes(1);

  const next = (mockPhone.current = phone(church, ANN, 2));
  const restored = createSupabaseMessages(client, createPhonePasskeys(client));
  await expect(restored.setUpMessages(next.viewer)).resolves.toEqual({ ok: true });
  await expect(restored.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  expect(f.native.usePasskey).toHaveBeenCalledWith("app.two42.io", Buffer.alloc(32, 5).toString("base64url"), PASSKEY_SALT, f.registered);
});

it.each([
  ["the server doesn't know it", { data: false, error: null }, "deleted"],
  ["the server knows it", { data: true, error: null }, "failed"],
  ["the lookup fails", { data: null, error: { code: "57014" } }, "failed"],
])("the app looks a refused passkey up by its id, and answers for when %s", async (_when, answer, why) => {
  const f = (mockPhone.passkeys = fakePasskeys());
  await f.passkeys().add();
  const [id] = f.registered.splice(0);
  const rpc = jest.fn(async () => answer);
  const client = { auth: { passkey: f.auth }, rpc } as unknown as SupabaseClient;
  await expect(createPhonePasskeys(client).signIn()).resolves.toEqual({ ok: false, why });
  expect(rpc.mock.calls).toEqual([["passkey_registered", { _credential_id: id }]]);
});

it("the app asks the server, with no sign-in of its own, before deleting on a phone with no passcode", async () => {
  const { ann, client, messages } = await annsPhone();
  const { sessionId } = ann.saved.value as { sessionId: string };
  ann.lock.passcode.value = "none";
  await messages.sweepMessages();
  ann.signedOut();
  const kept = [...ann.folder.files.keys()].filter((name) => name.startsWith(`${ANN}/`));
  expect(kept).not.toEqual([]);

  const answers = (answer: { data: unknown; error: unknown }) => mockSignedOut.rpc.mockReturnValue({ abortSignal: async () => answer });
  answers({ data: null, error: { code: "500" } });
  await messages.sweepMessages();
  expect(mockSignedOut.rpc).toHaveBeenCalledWith("sign_in_state", { _profile_id: ANN, _session_id: sessionId });
  expect([...ann.folder.files.keys()]).toEqual(expect.arrayContaining(kept));
  expect(ann.keychain.size).toBeGreaterThan(0);

  answers({ data: "ended", error: null });
  await messages.sweepMessages();
  expect([...ann.folder.files.keys()].filter((name) => name.startsWith(`${ANN}/`))).toEqual([]);
  expect(ann.keychain.size).toBe(0);
  expect(client.rpc).not.toHaveBeenCalled();
});

it("the app clears the phone's notifications when someone signs out", async () => {
  const { messages } = await annsPhone();
  expect(dismissDelivered).not.toHaveBeenCalled();
  await messages.leaveMessages(ANN, "keep");
  expect(dismissDelivered).toHaveBeenCalled();
});

it("the app clears the phone's notifications when it runs with nobody signed in", async () => {
  const { ann, messages } = await annsPhone();
  await messages.sweepMessages();
  expect(dismissDelivered).not.toHaveBeenCalled();
  ann.signedOut();
  await messages.sweepMessages();
  expect(dismissDelivered).toHaveBeenCalled();
});
