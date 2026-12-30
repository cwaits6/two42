import { mappablePlace, type GeocodeResult } from "@/components/events/mapPlace";
import { logError } from "@/lib/log";

const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
const PLACE_URL = "https://places.googleapis.com/v1/places/";
const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const STATIC_MAP_URL = "https://maps.googleapis.com/maps/api/staticmap";

const LOOKUP_MS = 5000;
const MAP_MS = 8000;
const MAP_ZOOM = 15;
/** The largest picture Google draws, in points, and the densest. */
const MAP_MAX_WIDTH = 640;
const MAP_MAX_SCALE = 2;

export type LocationSuggestion = { id: string; text: string; main: string; secondary: string | null };
export type MapSize = { width: number; height: number; scale: number };

/** The server's Google key. Empty means event locations are not set up, on the website and in the phone app. */
export function locationKey(): string {
  return process.env.GOOGLE_MAPS_SERVER_API_KEY?.trim() ?? "";
}

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/**
 * Address suggestions for what a host has typed. `session` groups the typing
 * and the choice that follows into one billed session. Google gets the text,
 * the session and the key, and nothing about who asked. Empty when it fails.
 */
export async function suggestLocations(input: string, session: string): Promise<LocationSuggestion[]> {
  try {
    const response = await fetch(AUTOCOMPLETE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": locationKey() },
      body: JSON.stringify({ input, sessionToken: session }),
      signal: AbortSignal.timeout(LOOKUP_MS),
    });
    if (!response.ok) {
      logError("Location suggestions refused", { status: response.status }, { step: "places_autocomplete" });
      return [];
    }
    const suggestions = record(await response.json()).suggestions;
    if (!Array.isArray(suggestions)) return [];
    return suggestions.flatMap((suggestion) => {
      const prediction = record(record(suggestion).placePrediction);
      const id = text(prediction.placeId);
      const full = text(record(prediction.text).text);
      if (!id || !full) return [];
      const format = record(prediction.structuredFormat);
      return [{ id, text: full, main: text(record(format.mainText).text) ?? full, secondary: text(record(format.secondaryText).text) }];
    });
  } catch (error) {
    logError("Location suggestions unavailable", error, { step: "places_autocomplete" });
    return [];
  }
}

/** The full address of a chosen suggestion, which ends its billed session. Null when it cannot be read. */
export async function locationAddress(id: string, session: string): Promise<string | null> {
  try {
    const response = await fetch(`${PLACE_URL}${encodeURIComponent(id)}?sessionToken=${encodeURIComponent(session)}`, {
      headers: { "X-Goog-Api-Key": locationKey(), "X-Goog-FieldMask": "formattedAddress,displayName" },
      signal: AbortSignal.timeout(LOOKUP_MS),
    });
    if (!response.ok) {
      logError("Location details refused", { status: response.status }, { step: "place_details" });
      return null;
    }
    const place = record(await response.json());
    return text(place.formattedAddress) ?? text(record(place.displayName).text);
  } catch (error) {
    logError("Location details unavailable", error, { step: "place_details" });
    return null;
  }
}

/** Google's answer with every field checked, since it comes from outside. */
function geocodeResults(results: unknown): GeocodeResult[] {
  if (!Array.isArray(results)) return [];
  return results.flatMap((result) => {
    const { formatted_address, partial_match, types, geometry } = record(result);
    const { lat, lng } = record(record(geometry).location);
    if (typeof lat !== "number" || typeof lng !== "number") return [];
    return [
      {
        formatted_address: text(formatted_address) ?? "",
        partial_match: partial_match === true,
        types: Array.isArray(types) ? types.filter((t): t is string => typeof t === "string") : [],
        geometry: { location: { lat, lng } },
      },
    ];
  });
}

/**
 * `found: false` only when Google answered and the location is not a real
 * address. A failure carries no `found`, so a caller keeps the first and asks
 * again after the second.
 */
export type LocationMap = { map: string; address?: string } | { map: null; found?: false };

const NOT_AN_ADDRESS: LocationMap = { map: null, found: false };
const FAILED: LocationMap = { map: null };

/**
 * A map picture of an event's location as base64 PNG, when the location is a
 * real address. The coordinates stay on the server. `withAddress` adds the
 * address the picture shows; without it the answer is the one installed phone
 * app versions read.
 */
export async function locationMap(
  location: string,
  size: MapSize,
  { withAddress = false }: { withAddress?: boolean } = {}
): Promise<LocationMap> {
  const key = locationKey();
  let step = "geocode";
  try {
    const geocode = await fetch(`${GEOCODE_URL}?${new URLSearchParams({ address: location, key })}`, {
      signal: AbortSignal.timeout(MAP_MS),
    });
    if (!geocode.ok) {
      logError("Location geocode refused", { status: geocode.status }, { step });
      return FAILED;
    }
    const answer = record(await geocode.json());
    if (answer.status !== "OK") {
      if (answer.status === "ZERO_RESULTS") return NOT_AN_ADDRESS;
      logError("Location geocode refused", { code: answer.status }, { step });
      return FAILED;
    }
    const place = mappablePlace(geocodeResults(answer.results));
    if (!place) return NOT_AN_ADDRESS;

    step = "static_map";
    const width = Math.min(Math.round(size.width), MAP_MAX_WIDTH);
    const height = Math.max(1, Math.round((size.height * width) / size.width));
    const at = `${place.lat},${place.lng}`;
    const params = new URLSearchParams({
      center: at,
      zoom: String(MAP_ZOOM),
      size: `${width}x${height}`,
      scale: String(Math.min(size.scale, MAP_MAX_SCALE)),
      markers: at,
      key,
    });
    const picture = await fetch(`${STATIC_MAP_URL}?${params}`, { signal: AbortSignal.timeout(MAP_MS) });
    if (!picture.ok || !picture.headers.get("content-type")?.startsWith("image/")) {
      logError("Location map refused", { status: picture.status }, { step });
      return FAILED;
    }
    const map = Buffer.from(await picture.arrayBuffer()).toString("base64");
    return withAddress ? { map, address: place.address || location } : { map };
  } catch (error) {
    logError("Location map unavailable", error, { step });
    return FAILED;
  }
}
