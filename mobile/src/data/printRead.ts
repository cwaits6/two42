import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logWarn } from "@/log";

import { memberHeaders } from "./memberHeaders";

const ROUTE = "/g/[groupId]/directory/print";
// A group of hundreds of people is read in parts on the server, so it takes longer than most answers.
const TIMEOUT_MS = 60_000;

/** Every refusal is the one failed read; "network" is no answer at all. */
export type PrintReadFailure = { ok: false; failure: "network" | "failed" };

/**
 * Reads what to print from the web app, once, as the member. `parse` gives null for an answer that
 * isn't it.
 */
export async function printRead<T>(
  client: SupabaseClient,
  read: {
    kind: "contact-list" | "name-cards";
    groupId: string;
    groupIds: string[];
    query?: string;
    parse: (body: unknown) => T | null;
    refused: { message: string; step: string };
  },
): Promise<{ ok: true; value: T } | PrintReadFailure> {
  let response: Response;
  let body: string;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) return { ok: false, failure: "failed" };
    const query = `groups=${read.groupIds.map(encodeURIComponent).join(",")}${read.query ?? ""}`;
    response = await fetch(webUrl(`/api/groups/${encodeURIComponent(read.groupId)}/${read.kind}?${query}`), {
      signal: controller.signal,
      headers: memberHeaders(token),
    });
    body = await response.text();
  } catch {
    return { ok: false, failure: "network" };
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 200) {
    try {
      const value = read.parse(JSON.parse(body));
      if (value !== null) return { ok: true, value };
    } catch {
      // A 200 that isn't JSON is the sign-in page; it is logged with the refusals below.
    }
  }
  // Only the status: a success is everyone's details.
  logWarn(read.refused.message, undefined, { route: ROUTE, step: read.refused.step, ids: { status: response.status } });
  return { ok: false, failure: "failed" };
}
