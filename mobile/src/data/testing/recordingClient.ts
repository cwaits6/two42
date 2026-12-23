import type { SupabaseClient } from "@supabase/supabase-js";

import type { HiddenPerson } from "../hiddenPeople";
import { HIDDEN_RPC, hiddenRpc } from "./hiddenPeopleRpc";

export type Answer = { data: unknown; error: unknown };
export type Call = [method: string, ...args: unknown[]];

export const ok = (data: unknown): Answer => ({ data, error: null });
export const refused: Answer = { data: null, error: { code: "42501" } };

/**
 * A client for unit tests: every query on a table resolves to that table's
 * answer, or to the next of its answers when it has several, and each chained
 * call is recorded per query. `token` is the session's access token, and
 * `hidden` answers hidden_group_people(), which is not recorded.
 */
export function recordingClient(
  answers: Record<string, Answer | Answer[]>,
  {
    rpc = {},
    token = "token",
    hidden,
  }: { rpc?: Record<string, Answer>; token?: string | null; hidden?: HiddenPerson[] | Answer } = {},
) {
  const queries: Record<string, Call[][]> = {};
  const rpcs: Call[] = [];
  const asked: Record<string, number> = {};
  const client = {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
    from(table: string) {
      const calls: Call[] = [];
      (queries[table] ??= []).push(calls);
      const answer = () => {
        const given = answers[table];
        if (!Array.isArray(given)) return given;
        asked[table] = (asked[table] ?? 0) + 1;
        return given[Math.min(asked[table], given.length) - 1];
      };
      const chain: unknown = new Proxy(
        {},
        {
          get: (_, key: string) =>
            key === "then"
              ? (resolve: (value: unknown) => unknown) => resolve(answer())
              : (...args: unknown[]) => (calls.push([key, ...args]), chain),
        },
      );
      return chain;
    },
    rpc: (name: string, args?: unknown) =>
      name === HIDDEN_RPC ? hiddenRpc(hidden) : (rpcs.push([name, args]), Promise.resolve(rpc[name] ?? ok(null))),
  };
  return { client: client as unknown as SupabaseClient, queries, rpcs };
}

/** Answers the next fetch with this status and body, and records the request. */
export function respond(status: number, body: unknown, contentType = "application/json") {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(text, { status, headers: { "Content-Type": contentType } }),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

/** The page a request the web app does not accept as signed in is redirected to, which fetch follows to a 200. */
export const SIGN_IN_PAGE = "<!doctype html><title>Sign in</title>";
