import type { LocationSuggestion } from "@/lib/events/locationLookup";
import { logError } from "@/lib/log";

// The website's calls to two42's own location lookups, which ask Google. Each
// answers empty on any failure, so a form or an event's page stays usable.
// POST throughout, so nothing typed sits in an address.

export type { LocationSuggestion };

const LOOKUP_MS = 5000;
const MAP_MS = 10_000;
/** What the server accepts. Longer text is not an address, and asking would only be refused. */
const MAX_TYPED = 200;
const MAX_LOCATION = 500;

/** Set once the server says it has no Google key, so nothing more is asked until the page is loaded again. */
let notSetUp = false;

async function ask(lookup: "suggest" | "address" | "map", body: object, ms: number): Promise<Record<string, unknown>> {
  if (notSetUp) return {};
  const context = { route: "/api/locations", step: lookup };
  try {
    const response = await fetch(`/api/locations/${lookup}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
    const answer = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (response.ok) return answer;
    if (response.status === 503 && answer.code === "not_set_up") notSetUp = true;
    else logError("Location lookup refused", { status: response.status }, context);
  } catch (error) {
    logError("Location lookup unavailable", error, context);
  }
  return {};
}

/** Address suggestions for typed text. `session` groups the typing and the choice that follows into one billed session. */
export async function suggestLocations(input: string, session: string): Promise<LocationSuggestion[]> {
  const typed = input.trim();
  if (typed.length > MAX_TYPED) return [];
  const { suggestions } = await ask("suggest", { input: typed, session }, LOOKUP_MS);
  return Array.isArray(suggestions) ? (suggestions as LocationSuggestion[]) : [];
}

/** The full address of a chosen suggestion, or null. */
export async function locationAddress(id: string, session: string): Promise<string | null> {
  const { address } = await ask("address", { id, session }, LOOKUP_MS);
  return typeof address === "string" && address ? address : null;
}

export type MapPicture = { src: string; address: string };

/** The map picture of an event's location at double density, or null when there is none to show. */
export async function locationMap(location: string, size: { width: number; height: number }): Promise<MapPicture | null> {
  const place = location.trim();
  if (!place || place.length > MAX_LOCATION) return null;
  const { map, address } = await ask("map", { location: place, ...size, scale: 2, address: true }, MAP_MS);
  if (typeof map !== "string" || !map) return null;
  return { src: `data:image/png;base64,${map}`, address: typeof address === "string" && address ? address : place };
}
