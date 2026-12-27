import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import { contactList } from "./contactList";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const GROUP = "11111111-1111-4111-8111-111111111111";
const GROUP_B = "22222222-2222-4222-8222-222222222222";
const LIST = { groups: ["Group A"], churchName: "Grace Fellowship", printedOn: "December 26, 2026", entries: [{ id: "p1", title: "Secret Person" }] };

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

it("reads the checked groups' list as the member", async () => {
  const fetchMock = respond(200, JSON.stringify({ list: LIST }));
  await expect(contactList(webClient("tok"), GROUP, [GROUP, GROUP_B], true)).resolves.toEqual({ ok: true, list: LIST });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(`https://two42.io/api/groups/${GROUP}/contact-list?groups=${GROUP},${GROUP_B}`);
  expect(init?.headers).toEqual({ Authorization: "Bearer tok", "x-two42-cancelled-events": "1" });
});

it("asks for no photo links without photos", async () => {
  const fetchMock = respond(200, JSON.stringify({ list: LIST }));
  await contactList(webClient("tok"), GROUP, [GROUP], false);
  expect(fetchMock.mock.calls[0][0]).toBe(`https://two42.io/api/groups/${GROUP}/contact-list?groups=${GROUP}&photos=0`);
});

it("gives an empty list as a list", async () => {
  respond(200, JSON.stringify({ list: { ...LIST, entries: [] } }));
  expect(await contactList(webClient("tok"), GROUP, [GROUP], true)).toEqual({ ok: true, list: { ...LIST, entries: [] } });
});

it.each([400, 401, 403, 404, 409, 429, 500])("takes a %s as the one failed read, and logs only the status", async (status) => {
  respond(status, JSON.stringify({ list: LIST }));
  expect(await contactList(webClient("tok"), GROUP, [GROUP], true)).toEqual({ ok: false, failure: "failed" });
  expect(jest.mocked(logWarn).mock.calls).toEqual([
    ["Contact list refused", undefined, { route: "/g/[groupId]/directory/print", step: "contact_list", ids: { status } }],
  ]);
});

it("takes a 200 that isn't the list as a failed read", async () => {
  respond(200, "<html>Sign in</html>");
  expect(await contactList(webClient("tok"), GROUP, [GROUP], true)).toEqual({ ok: false, failure: "failed" });
  respond(200, JSON.stringify({}));
  expect(await contactList(webClient("tok"), GROUP, [GROUP], true)).toEqual({ ok: false, failure: "failed" });
});

it("fails without a request when the member is signed out", async () => {
  const fetchMock = respond(200, JSON.stringify({ list: LIST }));
  expect(await contactList(webClient(null), GROUP, [GROUP], true)).toEqual({ ok: false, failure: "failed" });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("says so when no answer came", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  expect(await contactList(webClient("tok"), GROUP, [GROUP], true)).toEqual({ ok: false, failure: "network" });
});
