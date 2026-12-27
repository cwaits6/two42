import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import { attendeeList } from "./attendeeList";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const CSV = "Name,Household\r\nZoë Secretname,";
const NAMED = { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="attendee-list-canoe-trip-2026-10-04.csv"' };

function webClient(token: string | null) {
  return {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  } as unknown as SupabaseClient;
}

function respond(status: number, body: string, headers: Record<string, string> = {}) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(body, { status, headers }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}
const read = (token: string | null = "tok") => attendeeList(webClient(token), "g1", "e1", "2026-10-04");

beforeEach(() => jest.clearAllMocks());

it("reads the date's file as the member, a cancelled event's included, and keeps the mark its accents need", async () => {
  const fetchMock = respond(200, `\uFEFF${CSV}`, NAMED);
  await expect(read()).resolves.toEqual({ ok: true, fileName: "attendee-list-canoe-trip-2026-10-04.csv", csv: `\uFEFF${CSV}` });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://two42.io/api/groups/g1/events/e1/attendee-list?date=2026-10-04");
  expect(init?.headers).toEqual({ Authorization: "Bearer tok", "x-two42-cancelled-events": "1" });
});

it.each([
  ['attachment; filename="../../a b.csv"', "ab.csv"],
  ['attachment; filename="...csv"', "attendee-list-2026-10-04.csv"],
  ["", "attendee-list-2026-10-04.csv"],
])("keeps the file name %j to letters, digits and dashes", async (disposition, fileName) => {
  respond(200, CSV, { ...NAMED, "Content-Disposition": disposition });
  await expect(read()).resolves.toMatchObject({ fileName });
});

it.each([
  [401, "Couldn't make the attendee list. Sign in again, then try again."],
  [403, "Couldn't make the attendee list. You don't have permission to do that."],
  [404, "Couldn't make the attendee list. Try again."],
  [500, "Couldn't make the attendee list. Try again."],
])("says what a %i means, and logs only the status", async (status, message) => {
  respond(status, CSV);
  await expect(read()).resolves.toEqual({ ok: false, message });
  expect(jest.mocked(logWarn).mock.calls).toEqual([
    ["Attendee list refused", undefined, { route: "/g/[groupId]/calendar/[id]", step: "attendee_list", ids: { status } }],
  ]);
});

it("takes the sign-in page for signed out, and makes no request without a session", async () => {
  const signIn = { ok: false, message: "Couldn't make the attendee list. Sign in again, then try again." };
  respond(200, "<html>", { "Content-Type": "text/html" });
  await expect(read()).resolves.toEqual(signIn);
  const fetchMock = respond(200, CSV, NAMED);
  await expect(read(null)).resolves.toEqual(signIn);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("says to check the connection when no answer came", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  }) as unknown as typeof fetch;
  await expect(read()).resolves.toEqual({ ok: false, message: "Couldn't make the attendee list. Check your connection and try again." });
});
