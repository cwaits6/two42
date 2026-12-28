import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import { nameCards } from "./nameCards";
import { createSupabaseBackend } from "./supabaseBackend";
import type { Viewer } from "./types";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const GROUP = "11111111-1111-4111-8111-111111111111";
const GROUP_B = "22222222-2222-4222-8222-222222222222";
const CARDS = [{ name: "Secret Person", initials: "SP", photo: "https://photos.example/p1.jpg", groups: ["Group A", "Group B"] }];

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

beforeEach(() => jest.clearAllMocks());

it("reads the checked groups' cards as the member, in the order given", async () => {
  const fetchMock = respond(200, JSON.stringify({ cards: CARDS }));
  await expect(nameCards(webClient("tok"), GROUP, [GROUP, GROUP_B])).resolves.toEqual({ ok: true, cards: CARDS });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(`https://two42.io/api/groups/${GROUP}/name-cards?groups=${GROUP},${GROUP_B}`);
  expect(init?.headers).toEqual({ Authorization: "Bearer tok", "x-two42-cancelled-events": "1" });
});

it("asks for every checked group through the app's backend", async () => {
  const fetchMock = respond(200, JSON.stringify({ cards: CARDS }));
  const backend = createSupabaseBackend(webClient("tok"));
  expect(await backend.nameCards({ userId: "u1" } as Viewer, GROUP, [GROUP, GROUP_B])).toEqual({ ok: true, cards: CARDS });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    `https://two42.io/api/groups/${GROUP}/name-cards?groups=${GROUP},${GROUP_B}`,
  ]);
});

it("gives no cards as no cards", async () => {
  respond(200, JSON.stringify({ cards: [] }));
  expect(await nameCards(webClient("tok"), GROUP, [GROUP])).toEqual({ ok: true, cards: [] });
});

it.each([400, 401, 403, 404, 409, 429, 500])("takes a %s as the one failed read, and logs only the status", async (status) => {
  respond(status, JSON.stringify({ cards: CARDS }));
  expect(await nameCards(webClient("tok"), GROUP, [GROUP])).toEqual({ ok: false, failure: "failed" });
  expect(jest.mocked(logWarn).mock.calls).toEqual([
    ["Name cards refused", undefined, { route: "/g/[groupId]/directory/print", step: "name_cards", ids: { status } }],
  ]);
});

it("takes a 200 that isn't the cards as a failed read", async () => {
  respond(200, "<html>Sign in</html>");
  expect(await nameCards(webClient("tok"), GROUP, [GROUP])).toEqual({ ok: false, failure: "failed" });
  respond(200, JSON.stringify({}));
  expect(await nameCards(webClient("tok"), GROUP, [GROUP])).toEqual({ ok: false, failure: "failed" });
});

it("fails without a request when the member is signed out", async () => {
  const fetchMock = respond(200, JSON.stringify({ cards: CARDS }));
  expect(await nameCards(webClient(null), GROUP, [GROUP])).toEqual({ ok: false, failure: "failed" });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("says so when no answer came", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  expect(await nameCards(webClient("tok"), GROUP, [GROUP])).toEqual({ ok: false, failure: "network" });
});
