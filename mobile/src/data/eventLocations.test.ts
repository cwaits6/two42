import { createSupabaseEventLocations } from "./eventLocations";
import { recordingClient, respond, SIGN_IN_PAGE } from "./testing/recordingClient";

jest.mock("@/config", () => ({ webUrl: (path: string) => `https://web.test${path}` }));
const mockLog = jest.fn((..._args: unknown[]) => "ref-1");
jest.mock("@/log", () => ({ logError: (...args: unknown[]) => mockLog(...args) }));

const SESSION = "0b0e7a52-3c0f-4f43-9a52-6c1d1f0a9b11";
const TYPED = "200 Oak Street";
const SIZE = { width: 320, height: 140, scale: 3 };
const ROW = { id: "abc_123", text: "200 Oak Street, Springfield, IL, USA", main: "200 Oak Street", secondary: "Springfield, IL, USA" };

const locations = (token: string | null = "token") => createSupabaseEventLocations(recordingClient({}, { token }).client);

beforeEach(() => jest.clearAllMocks());

describe("address suggestions", () => {
  it("are asked of the web app as the member, with the text and the session in the body", async () => {
    const fetched = respond(200, { suggestions: [ROW, { id: "def", text: "Oak Hall" }, { text: "no id" }] });
    expect(await locations().suggestLocations(TYPED, SESSION)).toEqual([ROW, { id: "def", text: "Oak Hall", main: "Oak Hall", secondary: null }]);
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("https://web.test/api/locations/suggest");
    expect(init).toMatchObject({ method: "POST", headers: { Authorization: "Bearer token" } });
    expect(JSON.parse(init!.body as string)).toEqual({ input: TYPED, session: SESSION });
  });

  it.each([
    ["the server refuses", 500, { error: "x" }],
    ["there are too many requests", 429, { error: "x" }],
    ["event locations are not set up", 503, { code: "not_set_up" }],
    ["the request is not taken as signed in", 200, SIGN_IN_PAGE],
    ["the answer has another shape", 200, { suggestions: "none" }],
  ])("are none when %s", async (_name, status, body) => {
    respond(status, body);
    expect(await locations().suggestLocations(TYPED, SESSION)).toEqual([]);
  });

  it("are none with no network and when signed out", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
    expect(await locations().suggestLocations(TYPED, SESSION)).toEqual([]);
    expect(await locations(null).suggestLocations(TYPED, SESSION)).toEqual([]);
  });

  it("log a failure without what was typed, and nothing when event locations are not set up", async () => {
    respond(500, { error: `no ${TYPED}` });
    await locations().suggestLocations(TYPED, SESSION);
    global.fetch = jest.fn().mockRejectedValue(new Error(`offline ${TYPED}`));
    await locations().suggestLocations(TYPED, SESSION);
    expect(mockLog).toHaveBeenCalledTimes(2);
    expect(mockLog.mock.calls[0]).toEqual(["Event location lookup refused", { status: 500 }, { route: "/api/locations", step: "suggest" }]);
    expect(mockLog.mock.calls[1][2]).toEqual({ route: "/api/locations", step: "suggest" });
    expect(JSON.stringify(mockLog.mock.calls.map(([what, , context]) => [what, context]))).not.toContain("Oak");
    mockLog.mockClear();
    respond(503, { code: "not_set_up" });
    await locations().suggestLocations(TYPED, SESSION);
    expect(mockLog).not.toHaveBeenCalled();
  });
});

describe("the full address of a suggestion", () => {
  it("is asked with the same session", async () => {
    const fetched = respond(200, { address: "200 Oak St, Springfield, IL 62701, USA" });
    expect(await locations().locationAddress("abc_123", SESSION)).toBe("200 Oak St, Springfield, IL 62701, USA");
    expect(fetched.mock.calls[0][0]).toBe("https://web.test/api/locations/address");
    expect(JSON.parse(fetched.mock.calls[0][1]!.body as string)).toEqual({ id: "abc_123", session: SESSION });
  });

  it("is null when it can't be read", async () => {
    for (const [status, body] of [[200, { address: null }], [503, { code: "not_set_up" }], [500, {}], [200, SIGN_IN_PAGE]] as const) {
      respond(status, body);
      expect(await locations().locationAddress("abc_123", SESSION)).toBeNull();
    }
    global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
    expect(await locations().locationAddress("abc_123", SESSION)).toBeNull();
  });
});

describe("the map of a location", () => {
  it("is asked with the location and the size in the body, never in the address", async () => {
    const fetched = respond(200, { map: "AQID" });
    expect(await locations().locationMap(TYPED, SIZE)).toBe("AQID");
    expect(fetched.mock.calls[0][0]).toBe("https://web.test/api/locations/map");
    expect(JSON.parse(fetched.mock.calls[0][1]!.body as string)).toEqual({ location: TYPED, ...SIZE });
  });

  it("is null when the server has none, is not set up, refuses, or can't be reached", async () => {
    for (const [status, body] of [[200, { map: null }], [503, { code: "not_set_up" }], [500, {}], [200, SIGN_IN_PAGE]] as const) {
      respond(status, body);
      expect(await locations().locationMap(TYPED, SIZE)).toBeNull();
    }
    global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
    expect(await locations().locationMap(TYPED, SIZE)).toBeNull();
    expect(await locations(null).locationMap(TYPED, SIZE)).toBeNull();
  });

  it("is asked once for a location and size the server answered, and again after a failure", async () => {
    const backend = locations();
    const failed = respond(500, {});
    expect(await backend.locationMap(TYPED, SIZE)).toBeNull();
    expect(failed).toHaveBeenCalledTimes(1);
    const fetched = respond(200, { map: "AQID" });
    expect(await backend.locationMap(TYPED, SIZE)).toBe("AQID");
    expect(await backend.locationMap(TYPED, SIZE)).toBe("AQID");
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(await backend.locationMap("Room 242", SIZE)).toBe("AQID");
    expect(await backend.locationMap(TYPED, { ...SIZE, width: 400 })).toBe("AQID");
    expect(fetched).toHaveBeenCalledTimes(3);
    const none = respond(200, { map: null, found: false });
    expect(await backend.locationMap("Fellowship hall", SIZE)).toBeNull();
    expect(await backend.locationMap("Fellowship hall", SIZE)).toBeNull();
    expect(none).toHaveBeenCalledTimes(1);
  });

  it("is asked again after the server could not reach Google, which it answers as no map", async () => {
    const backend = locations();
    const failed = respond(200, { map: null });
    expect(await backend.locationMap(TYPED, SIZE)).toBeNull();
    expect(await backend.locationMap(TYPED, SIZE)).toBeNull();
    expect(failed).toHaveBeenCalledTimes(2);
    respond(200, { map: "AQID" });
    expect(await backend.locationMap(TYPED, SIZE)).toBe("AQID");
  });
});
