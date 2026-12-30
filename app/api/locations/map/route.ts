import { createAttemptLimiter } from "@/lib/attemptLimit";
import { locationMap, type MapSize } from "@/lib/events/locationLookup";
import { answer, isRecord, lookupRequest } from "../caller";

const limiter = createAttemptLimiter({ limit: 60, windowMs: 60_000 });

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function parse(body: unknown): { location: string; size: MapSize; withAddress: boolean } | null {
  if (!isRecord(body)) return null;
  const { location, width, height, scale, address = false } = body;
  if (typeof location !== "string") return null;
  const place = location.trim();
  if (place.length < 1 || place.length > 500) return null;
  if (!whole(width, 100, 2000) || !whole(height, 50, 1000) || !whole(scale, 1, 3)) return null;
  if (typeof address !== "boolean") return null;
  return { location: place, size: { width, height, scale }, withAddress: address };
}

/**
 * The map picture for an event's page, as base64 in JSON so the location
 * never sits in an address. `found: false` says the location is not a real
 * address, which the phone app may keep; a Google failure carries no `found`.
 * The website asks for the address with `address: true`. Installed phone app
 * versions don't send the field, and must keep getting the answer without it.
 */
export async function POST(request: Request) {
  const asked = await lookupRequest(request, parse, limiter);
  if (!asked.ok) return asked.response;
  const { location, size, withAddress } = asked.body;
  return answer(await locationMap(location, size, { withAddress }));
}
