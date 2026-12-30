import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const SESSION = "0b0e7a52-3c0f-4f43-9a52-6c1d1f0a9b11";
const TYPED = "200 Oak Street";
const SIZE = { width: 390, height: 293 };
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let lookups: typeof import("./locationLookups");

beforeEach(async () => {
  // Each test starts as a newly loaded page does.
  vi.resetModules();
  fetchMock.mockReset();
  logError.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  lookups = await import("./locationLookups");
});

afterEach(() => vi.unstubAllGlobals());

const sent = (call = 0) => {
  const [url, init] = fetchMock.mock.calls[call];
  expect(init.method).toBe("POST");
  return { url, body: JSON.parse(init.body) };
};

describe("the website's location lookups", () => {
  it("asks two42's server for suggestions, and answers them", async () => {
    const suggestion = { id: "a", text: "200 Oak Street, Springfield", main: "200 Oak Street", secondary: "Springfield" };
    fetchMock.mockResolvedValue(json({ suggestions: [suggestion] }));
    expect(await lookups.suggestLocations(` ${TYPED} `, SESSION)).toEqual([suggestion]);
    expect(sent()).toEqual({ url: "/api/locations/suggest", body: { input: TYPED, session: SESSION } });
  });

  it("asks two42's server for a chosen suggestion's address", async () => {
    fetchMock.mockResolvedValueOnce(json({ address: "200 Oak St" })).mockResolvedValueOnce(json({ address: null }));
    expect(await lookups.locationAddress("abc", SESSION)).toBe("200 Oak St");
    expect(sent()).toEqual({ url: "/api/locations/address", body: { id: "abc", session: SESSION } });
    expect(await lookups.locationAddress("abc", SESSION)).toBeNull();
  });

  it("asks two42's server for the map and its address", async () => {
    fetchMock.mockResolvedValue(json({ map: "AQID", address: "200 Oak St" }));
    expect(await lookups.locationMap(TYPED, SIZE)).toEqual({ src: "data:image/png;base64,AQID", address: "200 Oak St" });
    expect(sent()).toEqual({ url: "/api/locations/map", body: { location: TYPED, ...SIZE, scale: 2, address: true } });
  });

  it("answers no map for text that is not an address, and logs nothing", async () => {
    fetchMock.mockResolvedValue(json({ map: null, found: false }));
    expect(await lookups.locationMap("Room 242", SIZE)).toBeNull();
    expect(logError).not.toHaveBeenCalled();
  });

  it("gives up after 5 seconds on suggestions and addresses, and 10 on a map", async () => {
    const limits: { ms: number; signal: AbortSignal }[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const { signal } = new AbortController();
      limits.push({ ms, signal });
      return signal;
    });
    try {
      fetchMock.mockImplementation(async () => json({}));
      await lookups.suggestLocations(TYPED, SESSION);
      await lookups.locationAddress("abc", SESSION);
      await lookups.locationMap(TYPED, SIZE);
      expect(limits.map(({ ms }) => ms)).toEqual([5000, 5000, 10_000]);
      limits.forEach(({ signal }, call) => expect(fetchMock.mock.calls[call][1].signal).toBe(signal));
    } finally {
      timeout.mockRestore();
    }
  });

  it("doesn't ask about text longer than the server accepts", async () => {
    expect(await lookups.suggestLocations("x".repeat(201), SESSION)).toEqual([]);
    expect(await lookups.locationMap("x".repeat(501), SIZE)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["refuses", () => fetchMock.mockImplementation(async () => json({ error: `no ${TYPED}` }, 429))],
    ["answers something else", () => fetchMock.mockImplementation(async () => new Response("<html>", { status: 502 }))],
    ["can't be reached", () => fetchMock.mockRejectedValue(new TypeError(`failed for ${TYPED}`))],
  ])("answers empty when the server %s, and logs nothing typed", async (_name, fail) => {
    fail();
    expect(await lookups.suggestLocations(TYPED, SESSION)).toEqual([]);
    expect(await lookups.locationAddress("abc", SESSION)).toBeNull();
    expect(await lookups.locationMap(TYPED, SIZE)).toBeNull();
    expect(logError.mock.calls.map(([, , context]) => context)).toEqual(
      ["suggest", "address", "map"].map((step) => ({ route: "/api/locations", step }))
    );
    const written = JSON.stringify(logError.mock.calls);
    for (const secret of [TYPED, SESSION, "abc"]) expect(written).not.toContain(secret);
  });

  it("asks once and stays quiet when the server has no Google key", async () => {
    fetchMock.mockImplementation(async () => json({ error: "Event locations are not set up.", code: "not_set_up" }, 503));
    expect(await lookups.suggestLocations(TYPED, SESSION)).toEqual([]);
    expect(await lookups.suggestLocations(`${TYPED} W`, SESSION)).toEqual([]);
    expect(await lookups.locationMap(TYPED, SIZE)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
  });

  it("keeps asking after any other 503", async () => {
    fetchMock.mockImplementation(async () => json({}, 503));
    await lookups.suggestLocations(TYPED, SESSION);
    await lookups.suggestLocations(TYPED, SESSION);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
