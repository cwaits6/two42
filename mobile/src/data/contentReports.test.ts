import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { createSupabaseContentReports, REPORT_GONE, REPORT_OWN, REPORT_SIGNED_OUT, UNNAMED_BLOCKED } from "./contentReports";
import type { HiddenPerson } from "./hiddenPeople";
import { hiddenPerson, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { Viewer } from "./types";

const viewer = { userId: "me", orgId: "org1" } as Viewer;

function setUp({ token = "t1" as string | null, rows = [] as object[], readError = null as object | null, hidden = [] as HiddenPerson[] } = {}) {
  type Query = { select: jest.Mock; eq: jest.Mock; in: jest.Mock };
  const query: Query = {
    select: jest.fn((): Query => query),
    eq: jest.fn((): Query => query),
    in: jest.fn(async () => ({ data: rows, error: readError })),
  };
  const from = jest.fn(() => query);
  const client = {
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
    from,
    rpc: () => hiddenRpc(hidden),
  } as unknown as SupabaseClient;
  return { reports: createSupabaseContentReports(client), from, query };
}

function respond(status: number, body: unknown) {
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("reportContent", () => {
  it("posts the kind, id and note to the web route as the signed-in member", async () => {
    const fetchMock = respond(200, { id: "r1" });
    const { reports } = setUp();
    await expect(reports.reportContent(viewer, { kind: "prayer_comment", id: "c1", note: "  Unkind  " })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/reports$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ kind: "prayer_comment", id: "c1", note: "Unkind" });
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer t1");
  });

  it("sends no note when none was written", async () => {
    const fetchMock = respond(200, { id: "r1" });
    const { reports } = setUp();
    await reports.reportContent(viewer, { kind: "profile", id: "p1", note: "   " });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ kind: "profile", id: "p1" });
  });

  it.each([
    [403, { error: "own" }, REPORT_OWN],
    [404, { error: "Not found" }, REPORT_GONE],
    [401, { error: "Unauthorized" }, REPORT_SIGNED_OUT],
    // The sign-in page a refused request is redirected to.
    [200, null, REPORT_SIGNED_OUT],
    [400, { error: "Invalid" }, "Couldn't send the report. Try again."],
  ])("says why a %i was refused", async (status, body, message) => {
    respond(status, body);
    const { reports } = setUp();
    await expect(reports.reportContent(viewer, { kind: "prayer_request", id: "r1" })).resolves.toEqual({ ok: false, message });
  });

  it("asks to sign in again without a session, and never calls the route", async () => {
    const fetchMock = respond(200, { id: "r1" });
    const { reports } = setUp({ token: null });
    await expect(reports.reportContent(viewer, { kind: "prayer_request", id: "r1" })).resolves.toEqual({ ok: false, message: REPORT_SIGNED_OUT });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says to check the connection when the request never got an answer", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const { reports } = setUp();
    const result = await reports.reportContent(viewer, { kind: "prayer_request", id: "r1" });
    expect(result).toEqual({ ok: false, message: "Couldn't send the report. Check your connection and try again." });
  });
});

describe("blockedNames", () => {
  it("names each person from the directory in the viewer's org, in the order given", async () => {
    const { reports, from, query } = setUp({
      rows: [
        { id: "b", first_name: "Bo", last_name: "Lee", preferred_name: null, suffix: null },
        { id: "a", first_name: "Annabel", last_name: "Ng", preferred_name: "Ann", suffix: null },
      ],
    });
    await expect(reports.blockedNames(viewer, ["a", "b", "gone"])).resolves.toEqual([
      { id: "a", name: "Ann Ng", firstName: "Ann" },
      { id: "b", name: "Bo Lee", firstName: "Bo" },
      { id: "gone", name: UNNAMED_BLOCKED, firstName: UNNAMED_BLOCKED },
    ]);
    expect(from).toHaveBeenCalledWith("profiles_directory");
    expect(query.eq).toHaveBeenCalledWith("org_id", "org1");
  });

  it("names a hidden person", async () => {
    const { reports } = setUp({ hidden: [hiddenPerson("h1", "Ruth", "Fixtureton")] });
    await expect(reports.blockedNames(viewer, ["h1"])).resolves.toEqual([{ id: "h1", name: "Ruth Fixtureton", firstName: "Ruth" }]);
  });

  it("reads nothing for nobody", async () => {
    const { reports, from } = setUp();
    await expect(reports.blockedNames(viewer, [])).resolves.toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it("throws a ReadError when the names couldn't be read", async () => {
    const { reports } = setUp({ readError: { message: "boom" } });
    await expect(reports.blockedNames(viewer, ["a"])).rejects.toBeInstanceOf(ReadError);
  });
});
