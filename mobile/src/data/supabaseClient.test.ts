import { createClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";

import { createSignedOutClient, createSupabaseClient, savedSession, sessionItem } from "./supabaseClient";

const URL_SET = "https://abcdefgh.supabase.co";
jest.mock("@/config", () => ({ SUPABASE_URL: "https://abcdefgh.supabase.co", SUPABASE_PUBLISHABLE_KEY: "key" }));
jest.mock("@/log", () => ({ logWarn: jest.fn() }));
jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("@supabase/supabase-js", () => ({ createClient: jest.fn(() => ({ auth: {} })), processLock: jest.fn() }));

const ANN = "a0000000-0000-4000-8000-000000000001";
const SESSION = "e0000000-0000-4000-8000-000000000001";
const read = jest.mocked(SecureStore.getItemAsync);
const token = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

beforeEach(() => jest.clearAllMocks());

// The database hides every event cancelled as a whole from a client that doesn't send it.
it("says on every request that this version reads cancelled events", () => {
  createSupabaseClient();
  expect(jest.mocked(createClient).mock.calls[0][2]?.global?.headers).toEqual({ "x-two42-cancelled-events": "1" });
});

// An installed app keeps its session under this name; another one would sign everyone out.
it("keeps the session under the name the auth client gives it by default", () => {
  const real = jest.requireActual<typeof import("@supabase/supabase-js")>("@supabase/supabase-js");
  const client = real.createClient(URL_SET, "key", { auth: { persistSession: false, autoRefreshToken: false } });
  expect((client as unknown as { storageKey: string }).storageKey).toBe(sessionItem(URL_SET));
  createSupabaseClient();
  expect(jest.mocked(createClient).mock.calls[0][2]?.auth?.storageKey).toBe(sessionItem(URL_SET));
});

it("asks about another sign-in with a client that has none and keeps none", () => {
  createSignedOutClient();
  expect(jest.mocked(createClient).mock.calls[0][2]?.auth).toMatchObject({ persistSession: false, autoRefreshToken: false });
});

describe("the sign-in saved on this phone", () => {
  it("is the person and the sign-in's id, even with an expired token", async () => {
    read.mockResolvedValue(JSON.stringify({ access_token: token({ session_id: SESSION, exp: 1, name: "Zoë" }), user: { id: ANN } }));
    await expect(savedSession()).resolves.toEqual({ userId: ANN, sessionId: SESSION });
    expect(read).toHaveBeenCalledWith(sessionItem(URL_SET));
  });

  it("is none only when the keychain holds nothing", async () => {
    read.mockResolvedValue(null);
    await expect(savedSession()).resolves.toBe("none");
  });

  it.each([
    ["the keychain can't be read", () => read.mockRejectedValue(new Error("locked"))],
    ["what it holds isn't a session", () => read.mockResolvedValue("{")],
    ["it names nobody", () => read.mockResolvedValue("{}")],
  ])("is unreadable when %s", async (_, given) => {
    given();
    await expect(savedSession()).resolves.toBe("unreadable");
  });

  it("still names the person when the sign-in's id can't be read", async () => {
    read.mockResolvedValue(JSON.stringify({ access_token: "odd", user: { id: ANN } }));
    await expect(savedSession()).resolves.toEqual({ userId: ANN, sessionId: null });
  });
});
