import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

// The request client is the same for a cookie session and a verified bearer token: either gives a user or none.
let user: { id: string } | null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}));

const SESSION = "0b0e7a52-3c0f-4f43-9a52-6c1d1f0a9b11";
const TYPED = "200 Oak Street";
const fetchMock = vi.fn();

const google = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://two42.test/api/locations", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

const ROUTES = {
  suggest: { load: () => import("./suggest/route"), body: { input: TYPED, session: SESSION }, empty: { suggestions: [] } },
  address: { load: () => import("./address/route"), body: { id: "abc_123", session: SESSION }, empty: { address: null } },
  map: { load: () => import("./map/route"), body: { location: TYPED, width: 320, height: 140, scale: 3 }, empty: { map: null } },
} as const;
const NAMES = Object.keys(ROUTES) as (keyof typeof ROUTES)[];

beforeEach(() => {
  // Each test gets its own limiter: the routes hold theirs in module state.
  vi.resetModules();
  vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "server-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  logError.mockReset();
  user = { id: "user-1" };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(NAMES)("POST /api/locations/%s", (name) => {
  const route = ROUTES[name];

  it("refuses a person who is not signed in, by cookie or by token, before asking Google", async () => {
    user = null;
    const { POST } = await route.load();
    expect((await POST(post(route.body))).status).toBe(401);
    expect((await POST(post(route.body, { authorization: "Bearer expired" }))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 when event locations are not set up, and asks Google nothing", async () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "");
    const { POST } = await route.load();
    const response = await POST(post(route.body));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "not_set_up" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON or not an object", async () => {
    const { POST } = await route.load();
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post([]))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers empty when Google fails, never stores, and logs nothing that was sent", async () => {
    fetchMock.mockResolvedValue(google({ error: { message: `refused ${TYPED}` } }, 403));
    const { POST } = await route.load();
    const response = await POST(post(route.body));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(route.empty);
    expect(logError).toHaveBeenCalledTimes(1);
    const written = JSON.stringify(logError.mock.calls);
    for (const secret of [TYPED, "Oak", SESSION, "abc_123", "server-key"]) expect(written).not.toContain(secret);
  });
});

describe("POST /api/locations/suggest", () => {
  it.each([
    { input: "ab", session: SESSION },
    { input: "  ab  ", session: SESSION },
    { input: "x".repeat(201), session: SESSION },
    { input: 42, session: SESSION },
    { input: TYPED, session: "not-a-uuid" },
    { input: TYPED },
  ])("refuses %j", async (body) => {
    const { POST } = await ROUTES.suggest.load();
    expect((await POST(post(body))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers the suggestions for the trimmed text", async () => {
    fetchMock.mockResolvedValue(google({ suggestions: [{ placePrediction: { placeId: "abc_123", text: { text: "200 Oak Street, Springfield" } } }] }));
    const { POST } = await ROUTES.suggest.load();
    const response = await POST(post({ input: `  ${TYPED} `, session: SESSION }));
    expect(await response.json()).toEqual({
      suggestions: [{ id: "abc_123", text: "200 Oak Street, Springfield", main: "200 Oak Street, Springfield", secondary: null }],
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ input: TYPED, sessionToken: SESSION });
  });

  it("answers 429 past 60 in a minute for one person, and still serves another", async () => {
    fetchMock.mockImplementation(async () => google({ suggestions: [] }));
    const { POST } = await ROUTES.suggest.load();
    for (let i = 0; i < 60; i += 1) expect((await POST(post(ROUTES.suggest.body))).status).toBe(200);
    expect((await POST(post(ROUTES.suggest.body))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(60);
    user = { id: "user-2" };
    expect((await POST(post(ROUTES.suggest.body))).status).toBe(200);
  });
});

describe("POST /api/locations/address", () => {
  it.each([
    { id: "", session: SESSION },
    { id: "abc/../def", session: SESSION },
    { id: "abc_123", session: "nope" },
  ])("refuses %j", async (body) => {
    const { POST } = await ROUTES.address.load();
    expect((await POST(post(body))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers the full address", async () => {
    fetchMock.mockResolvedValue(google({ formattedAddress: "200 Oak St, Springfield, IL 62701, USA" }));
    const { POST } = await ROUTES.address.load();
    expect(await (await POST(post(ROUTES.address.body))).json()).toEqual({ address: "200 Oak St, Springfield, IL 62701, USA" });
  });

  it("reads the address of a suggestion with a long ID", async () => {
    const id = "x".repeat(400);
    fetchMock
      .mockResolvedValueOnce(google({ suggestions: [{ placePrediction: { placeId: id, text: { text: TYPED } } }] }))
      .mockResolvedValueOnce(google({ formattedAddress: "200 Oak St" }));
    const suggest = await ROUTES.suggest.load();
    const { suggestions } = await (await suggest.POST(post(ROUTES.suggest.body))).json();
    const { POST } = await ROUTES.address.load();
    const response = await POST(post({ id: suggestions[0].id, session: SESSION }));
    expect(await response.json()).toEqual({ address: "200 Oak St" });
    expect(fetchMock.mock.calls[1][0]).toContain(id);
  });

  it("answers 429 past 20 in a minute", async () => {
    fetchMock.mockImplementation(async () => google({}));
    const { POST } = await ROUTES.address.load();
    for (let i = 0; i < 20; i += 1) expect((await POST(post(ROUTES.address.body))).status).toBe(200);
    expect((await POST(post(ROUTES.address.body))).status).toBe(429);
  });
});

describe("POST /api/locations/map", () => {
  it.each([
    { location: "   ", width: 320, height: 140, scale: 2 },
    { location: "x".repeat(501), width: 320, height: 140, scale: 2 },
    { location: TYPED, width: 99, height: 140, scale: 2 },
    { location: TYPED, width: 320.5, height: 140, scale: 2 },
    { location: TYPED, width: 320, height: 1001, scale: 2 },
    { location: TYPED, width: 320, height: 140, scale: 4 },
    { location: TYPED, width: "320", height: 140, scale: 2 },
    { location: TYPED, width: 320, height: 140, scale: 2, address: "yes" },
    { location: TYPED, width: 320, height: 140, scale: 2, address: null },
  ])("refuses %j", async (body) => {
    const { POST } = await ROUTES.map.load();
    expect((await POST(post(body))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const drawn = () =>
    fetchMock
      .mockResolvedValueOnce(
        google({ status: "OK", results: [{ formatted_address: "200 Oak St", types: ["street_address"], geometry: { location: { lat: 39.8, lng: -89.6 } } }] })
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }));

  it("answers an installed phone app the picture as base64, and nothing else", async () => {
    drawn();
    const { POST } = await ROUTES.map.load();
    expect(await (await POST(post(ROUTES.map.body))).json()).toEqual({ map: "AQID" });
  });

  it("answers the website the picture and its address", async () => {
    drawn();
    const { POST } = await ROUTES.map.load();
    expect(await (await POST(post({ ...ROUTES.map.body, address: true }))).json()).toEqual({ map: "AQID", address: "200 Oak St" });
  });

  it("answers no picture for text that is not an address", async () => {
    fetchMock.mockResolvedValueOnce(
      google({ status: "OK", results: [{ formatted_address: "242 Some St", partial_match: true, types: ["street_address"], geometry: { location: { lat: 1, lng: 2 } } }] })
    );
    const { POST } = await ROUTES.map.load();
    expect(await (await POST(post({ ...ROUTES.map.body, location: "Room 242" }))).json()).toEqual({ map: null, found: false });
  });

  it("does not say the address is not real when Google fails, so the app asks again", async () => {
    fetchMock.mockResolvedValueOnce(google({ status: "OVER_QUERY_LIMIT", results: [] }));
    const { POST } = await ROUTES.map.load();
    expect(await (await POST(post(ROUTES.map.body))).json()).toEqual({ map: null });
  });

  it("answers 429 past 60 in a minute, and asks Google nothing for the 61st", async () => {
    fetchMock.mockImplementation(async () => google({ status: "ZERO_RESULTS", results: [] }));
    const { POST } = await ROUTES.map.load();
    for (let i = 0; i < 60; i += 1) expect((await POST(post(ROUTES.map.body))).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(60);
    expect((await POST(post(ROUTES.map.body))).status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(60);
  });
});
