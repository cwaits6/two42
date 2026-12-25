import { NextResponse } from "next/server";
import type { AttemptLimiter } from "@/lib/attemptLimit";
import { locationKey } from "@/lib/events/locationLookup";
import { createClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" };

export const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * The gate every location lookup passes: a signed-in person, a server with
 * event locations set up, a body the route accepts, and the person's own
 * limit, since each lookup is billed. Returns the parsed body or the refusal.
 */
export async function lookupRequest<T>(
  request: Request,
  parse: (body: unknown) => T | null,
  limiter: AttemptLimiter
): Promise<{ ok: true; body: T } | { ok: false; response: NextResponse }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, response: answer({ error: "Unauthorized" }, 401) };
  if (!locationKey()) return { ok: false, response: answer({ error: "Event locations are not set up.", code: "not_set_up" }, 503) };
  const body = parse(await request.json().catch(() => null));
  if (body === null) return { ok: false, response: answer({ error: "The request isn't valid." }, 400) };
  if (!limiter.take(user.id)) return { ok: false, response: answer({ error: "Too many requests. Try again in a minute." }, 429) };
  return { ok: true, body };
}
