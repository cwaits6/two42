import { createClient } from "@supabase/supabase-js";

import { createSupabaseClient } from "./supabaseClient";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock("@supabase/supabase-js", () => ({ createClient: jest.fn(() => ({ auth: {} })), processLock: jest.fn() }));

// The database hides every event cancelled as a whole from a client that doesn't send it.
it("says on every request that this version reads cancelled events", () => {
  createSupabaseClient();
  expect(jest.mocked(createClient).mock.calls[0][2]?.global?.headers).toEqual({ "x-two42-cancelled-events": "1" });
});
