// Prayer text is sealed with a key only the web app holds, so the wall and its
// comments are read and posted through the web app's prayer routes.
import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError } from "@/log";
import { toWallRow } from "@/shared/prayer";

import { ReadError, type CommentPosted } from "./backend";
import type { NewPrayerComment, PrayerBoard, PrayerComment } from "./types";

const ROUTE = "/g/[groupId]/prayer/requests";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function toComment(raw: Json): PrayerComment {
  return {
    id: text(raw.id),
    request_id: text(raw.request_id),
    body: text(raw.body),
    only_asker: raw.only_asker === true,
    hide_name: raw.hide_name === true,
    created_at: text(raw.created_at),
    mine: raw.mine === true,
    can_delete: raw.can_delete === true,
    first_name: textOrNull(raw.first_name),
    last_name: textOrNull(raw.last_name),
    preferred_name: textOrNull(raw.preferred_name),
    suffix: textOrNull(raw.suffix),
  };
}

/**
 * The route's answer, or null when it is not one: a sign-in page that fetch
 * followed a redirect to answers 200 too. Missing comments read as comments
 * that couldn't load, never as none.
 */
export function toPrayerBoard(body: unknown): PrayerBoard | null {
  if (!isObject(body) || !Array.isArray(body.requests)) return null;
  const comments = isObject(body.comments)
    ? Object.fromEntries(
        Object.entries(body.comments).map(([id, list]) => [
          id,
          Array.isArray(list) ? list.filter(isObject).map(toComment) : [],
        ]),
      )
    : null;
  return { requests: body.requests.filter(isObject).map(toWallRow), comments };
}

async function accessToken(client: SupabaseClient): Promise<string | null> {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session?.access_token ?? null;
}

export async function readPrayerBoard(client: SupabaseClient, groupId: string): Promise<PrayerBoard> {
  let response: Response;
  try {
    const token = await accessToken(client);
    if (!token) throw new ReadError(logError("Prayer requests read without a session", undefined, { route: ROUTE }));
    response = await fetch(webUrl(`/g/${groupId}/prayer/requests`), {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError(logError("Prayer requests read failed", error, { route: ROUTE }));
  }
  const board = response.ok ? toPrayerBoard(await response.json().catch(() => null)) : null;
  if (!board) throw new ReadError(logError("Prayer requests read refused", { status: response.status }, { route: ROUTE }));
  return board;
}

export async function postPrayerComment(
  client: SupabaseClient,
  groupId: string,
  requestId: string,
  comment: NewPrayerComment,
): Promise<CommentPosted> {
  const route = `${ROUTE}/[requestId]/comments`;
  try {
    const token = await accessToken(client);
    if (!token) return { ok: false, message: "Sign in again to post your comment." };
    const response = await fetch(webUrl(`/g/${groupId}/prayer/requests/${requestId}/comments`), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(comment),
    });
    const posted: unknown = response.ok ? await response.json().catch(() => null) : null;
    if (isObject(posted) && typeof posted.id === "string" && posted.id && typeof posted.created_at === "string") {
      return { ok: true, id: posted.id, created_at: posted.created_at };
    }
    logError("Prayer comment post refused", { status: response.status }, { route, ids: { request: requestId } });
  } catch (error) {
    logError("Prayer comment post failed", error, { route, ids: { request: requestId } });
  }
  return { ok: false, message: "Couldn't post your comment. Try again." };
}
