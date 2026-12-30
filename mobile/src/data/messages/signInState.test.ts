import type { SupabaseClient } from "@supabase/supabase-js";

import { createSignInState } from "./signInState";

jest.mock("@/log", () => ({ logWarn: jest.fn() }));

const ANN = "a0000000-0000-4000-8000-000000000001";
const SESSION = "e0000000-0000-4000-8000-000000000001";

function asking(answer: () => Promise<{ data: unknown; error: unknown }>) {
  const abortSignal = jest.fn((_signal: AbortSignal) => answer());
  const rpc = jest.fn((_name: string, _args: object) => ({ abortSignal }));
  return { rpc, abortSignal, ask: createSignInState(() => ({ rpc }) as unknown as SupabaseClient) };
}

describe("asking whether a sign-in still exists", () => {
  it.each(["active", "ended", "no_account"] as const)("passes on the server's answer %s, asked with the two ids only", async (word) => {
    const { ask, rpc } = asking(async () => ({ data: word, error: null }));
    await expect(ask(ANN, SESSION)).resolves.toBe(word);
    expect(rpc.mock.calls).toEqual([["sign_in_state", { _profile_id: ANN, _session_id: SESSION }]]);
  });

  it.each([
    ["no connection", async () => ({ data: null, error: { message: "Network request failed" } })],
    ["a server error", async () => ({ data: null, error: { code: "500" } })],
    ["another service's page", async () => ({ data: "<html></html>", error: null })],
    ["a word it doesn't know", async () => ({ data: "gone", error: null })],
    ["nothing", async () => ({ data: null, error: null })],
    ["an answer beside an error", async () => ({ data: "ended", error: { code: "PGRST000" } })],
    ["a call that throws", async () => Promise.reject(new Error("offline"))],
  ] as [string, () => Promise<{ data: unknown; error: unknown }>][])("is unclear on %s", async (_, answer) => {
    await expect(asking(answer).ask(ANN, SESSION)).resolves.toBe("unclear");
  });

  it("is unclear when no answer comes", async () => {
    jest.useFakeTimers();
    try {
      const abortSignal = (signal: AbortSignal) =>
        new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
      const answer = createSignInState(() => ({ rpc: () => ({ abortSignal }) }) as unknown as SupabaseClient)(ANN, SESSION);
      jest.advanceTimersByTime(15_000);
      await expect(answer).resolves.toBe("unclear");
    } finally {
      jest.useRealTimers();
    }
  });
});
