import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

import { locationAddress, locationKey, locationMap, suggestLocations } from "./locationLookup";

const SESSION = "0b0e7a52-3c0f-4f43-9a52-6c1d1f0a9b11";
const TYPED = "200 Oak Street";
const SIZE = { width: 320, height: 140, scale: 3 };
const fetchMock = vi.fn();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const picture = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } });

function geocoded(overrides: Record<string, unknown> = {}) {
  return json({
    status: "OK",
    results: [
      {
        formatted_address: "200 Oak St, Springfield, IL 62701, USA",
        types: ["street_address"],
        geometry: { location: { lat: 39.8, lng: -89.6 } },
        ...overrides,
      },
    ],
  });
}

const logged = () => JSON.stringify(logError.mock.calls);

beforeEach(() => {
  vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "server-key");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  logError.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("locationKey", () => {
  it("is empty when the variable is unset or blank", () => {
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "  ");
    expect(locationKey()).toBe("");
  });
});

describe("suggestLocations", () => {
  it("sends Google only the text, the session and the key", async () => {
    fetchMock.mockResolvedValue(json({ suggestions: [] }));
    await suggestLocations(TYPED, SESSION);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://places.googleapis.com/v1/places:autocomplete");
    expect(JSON.parse(init.body)).toEqual({ input: TYPED, sessionToken: SESSION });
    expect(init.headers).toEqual({ "Content-Type": "application/json", "X-Goog-Api-Key": "server-key" });
  });

  it("returns each place suggestion with its two lines", async () => {
    fetchMock.mockResolvedValue(
      json({
        suggestions: [
          {
            placePrediction: {
              placeId: "abc_123",
              text: { text: "200 Oak Street, Springfield, IL, USA" },
              structuredFormat: { mainText: { text: "200 Oak Street" }, secondaryText: { text: "Springfield, IL, USA" } },
            },
          },
          { placePrediction: { placeId: "def", text: { text: "Oak Hall" } } },
          { queryPrediction: { text: { text: "oak" } } },
        ],
      })
    );
    expect(await suggestLocations(TYPED, SESSION)).toEqual([
      { id: "abc_123", text: "200 Oak Street, Springfield, IL, USA", main: "200 Oak Street", secondary: "Springfield, IL, USA" },
      { id: "def", text: "Oak Hall", main: "Oak Hall", secondary: null },
    ]);
  });

  it("is empty when Google refuses, fails or times out, and logs nothing typed", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { message: `bad input ${TYPED}` } }, 403));
    expect(await suggestLocations(TYPED, SESSION)).toEqual([]);
    fetchMock.mockRejectedValueOnce(new DOMException(`timed out for ${TYPED}`, "TimeoutError"));
    expect(await suggestLocations(TYPED, SESSION)).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(2);
    expect(logError.mock.calls[0]).toEqual(["Location suggestions refused", { status: 403 }, { step: "places_autocomplete" }]);
    expect(logError.mock.calls[1][2]).toEqual({ step: "places_autocomplete" });
    expect(JSON.stringify(logError.mock.calls.map(([what, , context]) => [what, context]))).not.toContain("Oak");
    expect(logged()).not.toContain(SESSION);
  });
});

describe("locationAddress", () => {
  it("asks for the place with the same session and reads the formatted address", async () => {
    fetchMock.mockResolvedValue(json({ formattedAddress: "200 Oak St, Springfield, IL 62701, USA", displayName: { text: "Oak House" } }));
    expect(await locationAddress("abc_123", SESSION)).toBe("200 Oak St, Springfield, IL 62701, USA");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://places.googleapis.com/v1/places/abc_123?sessionToken=${SESSION}`);
    expect(init.headers).toEqual({ "X-Goog-Api-Key": "server-key", "X-Goog-FieldMask": "formattedAddress,displayName" });
  });

  it("falls back to the place's name, then to nothing", async () => {
    fetchMock.mockResolvedValueOnce(json({ displayName: { text: "Oak House" } }));
    expect(await locationAddress("abc", SESSION)).toBe("Oak House");
    fetchMock.mockResolvedValueOnce(json({}));
    expect(await locationAddress("abc", SESSION)).toBeNull();
  });

  it("is null when Google refuses or fails, and logs neither the place nor the session", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect(await locationAddress("abc_123", SESSION)).toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await locationAddress("abc_123", SESSION)).toBeNull();
    expect(logError).toHaveBeenCalledTimes(2);
    expect(logged()).not.toContain("abc_123");
    expect(logged()).not.toContain(SESSION);
  });
});

describe("locationMap", () => {
  it("draws a picture for a street address, with the size capped and the pin at the place", async () => {
    fetchMock.mockResolvedValueOnce(geocoded()).mockResolvedValueOnce(picture());
    expect(await locationMap(TYPED, { width: 1280, height: 280, scale: 3 })).toEqual({ map: Buffer.from([1, 2, 3]).toString("base64") });
    const geocode = new URL(fetchMock.mock.calls[0][0]);
    expect(geocode.origin + geocode.pathname).toBe("https://maps.googleapis.com/maps/api/geocode/json");
    expect(Object.fromEntries(geocode.searchParams)).toEqual({ address: TYPED, key: "server-key" });
    const map = new URL(fetchMock.mock.calls[1][0]);
    expect(map.origin + map.pathname).toBe("https://maps.googleapis.com/maps/api/staticmap");
    expect(Object.fromEntries(map.searchParams)).toEqual({
      center: "39.8,-89.6",
      zoom: "15",
      size: "640x140",
      scale: "2",
      markers: "39.8,-89.6",
      key: "server-key",
    });
  });

  it("adds the address only when asked, and falls back to the location when Google gives none", async () => {
    fetchMock.mockResolvedValueOnce(geocoded()).mockResolvedValueOnce(picture());
    expect(await locationMap(TYPED, SIZE, { withAddress: true })).toEqual({ map: "AQID", address: "200 Oak St, Springfield, IL 62701, USA" });
    fetchMock.mockResolvedValueOnce(geocoded({ formatted_address: undefined })).mockResolvedValueOnce(picture());
    expect(await locationMap(TYPED, SIZE, { withAddress: true })).toEqual({ map: "AQID", address: TYPED });
  });

  it("draws a picture for a named place", async () => {
    fetchMock.mockResolvedValueOnce(geocoded({ types: ["establishment", "point_of_interest"] })).mockResolvedValueOnce(picture());
    expect((await locationMap("Oak House", SIZE)).map).toBeTruthy();
  });

  it.each([
    ["a partial match, as a room number gets", () => geocoded({ partial_match: true })],
    ["a town alone", () => geocoded({ types: ["locality", "political"] })],
    ["a postal code alone", () => geocoded({ types: ["postal_code"] })],
    ["no result", () => json({ status: "ZERO_RESULTS", results: [] })],
  ])("says %s is not a real address, and asks for no picture", async (_name, answer) => {
    fetchMock.mockResolvedValueOnce(answer());
    expect(await locationMap("Room 242", SIZE)).toEqual({ map: null, found: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
  });

  it("draws nothing, and does not say the address is not real, when Google refuses the geocode", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "REQUEST_DENIED", error_message: `denied for ${TYPED}`, results: [] }));
    expect(await locationMap(TYPED, SIZE)).toEqual({ map: null });
    expect(logError).toHaveBeenCalledWith("Location geocode refused", { code: "REQUEST_DENIED" }, { step: "geocode" });
  });

  it("draws nothing when the geocode times out", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    expect(await locationMap(TYPED, SIZE)).toEqual({ map: null });
    expect(logError.mock.calls[0][2]).toEqual({ step: "geocode" });
  });

  it("draws nothing when the picture is refused or is not a picture", async () => {
    fetchMock.mockResolvedValueOnce(geocoded()).mockResolvedValueOnce(new Response("The Maps Static API is not enabled", { status: 403 }));
    expect(await locationMap(TYPED, SIZE)).toEqual({ map: null });
    fetchMock.mockResolvedValueOnce(geocoded()).mockResolvedValueOnce(json({ error: "nope" }));
    expect(await locationMap(TYPED, SIZE)).toEqual({ map: null });
    fetchMock.mockResolvedValueOnce(geocoded()).mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await locationMap(TYPED, SIZE)).toEqual({ map: null });
    expect(logError.mock.calls.map((call) => call[2])).toEqual([{ step: "static_map" }, { step: "static_map" }, { step: "static_map" }]);
    expect(JSON.stringify(logError.mock.calls.map(([what, , context]) => [what, context]))).not.toContain("Oak");
    expect(logged()).not.toContain("39.8");
  });
});
