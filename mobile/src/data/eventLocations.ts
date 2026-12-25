import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";

import { callWeb, field, text, type WebAnswer } from "./householdWrites";

const ROUTE = "/api/locations";
const LOOKUP_MS = 5_000;
const MAP_MS = 8_000;
const MAPS_KEPT = 20;

export type LocationSuggestion = { id: string; text: string; main: string; secondary: string | null };
export type MapSize = { width: number; height: number; scale: number };

/**
 * Address suggestions and the map of an event's location, asked of the web
 * app, which asks Google. None of them throws or says why it failed: no
 * network, a refusal and a server without event locations set up all answer
 * the same as nothing found, so the field stays a plain text field and the
 * event page shows no map.
 */
export type EventLocationsBackend = {
  /** `session` is one random id for a host's typing and the choice that follows. */
  suggestLocations(input: string, session: string): Promise<LocationSuggestion[]>;
  /** The full address of a chosen suggestion, or null when it couldn't be read. */
  locationAddress(id: string, session: string): Promise<string | null>;
  /** A PNG picture as base64, or null when the location is not a real address. */
  locationMap(location: string, size: MapSize): Promise<string | null>;
};

function suggestion(row: unknown): LocationSuggestion[] {
  const id = text(field(row, "id"));
  const full = text(field(row, "text"));
  if (!id || !full) return [];
  return [{ id, text: full, main: text(field(row, "main")) ?? full, secondary: text(field(row, "secondary")) || null }];
}

export function createSupabaseEventLocations(client: SupabaseClient): EventLocationsBackend {
  // Kept for the app session only, so opening an event again does not ask, and bill, again.
  const maps = new Map<string, string | null>();

  /** The body of a 200 answer, or null. Never logs what was sent. */
  async function ask(path: string, step: string, body: object, timeoutMs: number): Promise<unknown> {
    let answer: WebAnswer;
    try {
      answer = await callWeb(client, `${ROUTE}/${path}`, { method: "POST", body: JSON.stringify(body) }, timeoutMs);
    } catch (error) {
      logError("Event location lookup got no answer", error, { route: ROUTE, step });
      return null;
    }
    if (answer === "signedOut") return null;
    if (answer.status === 200) return answer.body;
    // A server without event locations set up is not a failure to find.
    if (field(answer.body, "code") !== "not_set_up") logError("Event location lookup refused", { status: answer.status }, { route: ROUTE, step });
    return null;
  }

  return {
    async suggestLocations(input, session) {
      const rows = field(await ask("suggest", "suggest", { input, session }, LOOKUP_MS), "suggestions");
      return Array.isArray(rows) ? rows.flatMap(suggestion) : [];
    },

    async locationAddress(id, session) {
      return text(field(await ask("address", "address", { id, session }, LOOKUP_MS), "address")) || null;
    },

    async locationMap(location, { width, height, scale }) {
      const key = `${width}x${height}@${scale}\n${location}`;
      const kept = maps.get(key);
      if (kept !== undefined) return kept;
      const body = await ask("map", "map", { location, width, height, scale }, MAP_MS);
      const map = text(field(body, "map")) || null;
      // The server answers "no map" for a Google failure too. Only `found: false` says the
      // location is not a real address; anything else is asked again next time.
      if (!map && field(body, "found") !== false) return null;
      if (maps.size >= MAPS_KEPT) maps.delete(maps.keys().next().value!);
      maps.set(key, map);
      return map;
    },
  };
}
