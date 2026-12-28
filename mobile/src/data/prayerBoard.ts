// Prayer text is sealed with a key only the web app holds, so the wall and its
// comments are read and posted through the web app's prayer routes.
import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { toWallRow, withHiddenAuthor } from "@/shared/prayer";
import { withHiddenWriter } from "@/shared/prayerComments";

import { memberHeaders } from "./memberHeaders";
import { ReadError, type CommentPosted, type WriteResult } from "./backend";
import type { NewPrayerComment, PrayerBoard, PrayerComment, PrayerTeam, PrayerWallRow, Viewer } from "./types";

const ROUTE = "/g/[groupId]/prayer/requests";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const nameOf = (raw: Json) => ({
  first_name: textOrNull(raw.first_name),
  last_name: textOrNull(raw.last_name),
  preferred_name: textOrNull(raw.preferred_name),
  suffix: textOrNull(raw.suffix),
});

function toRequest(raw: Json): PrayerWallRow {
  const hidden = raw.hidden_author;
  return withHiddenAuthor({
    ...toWallRow(raw),
    hidden_author: isObject(hidden) ? { ...nameOf(hidden), avatar_url: textOrNull(hidden.avatar_url) } : null,
  });
}

function toComment(raw: Json): PrayerComment {
  return withHiddenWriter({
    id: text(raw.id),
    request_id: text(raw.request_id),
    body: text(raw.body),
    only_asker: raw.only_asker === true,
    hide_name: raw.hide_name === true,
    created_at: text(raw.created_at),
    mine: raw.mine === true,
    can_delete: raw.can_delete === true,
    ...nameOf(raw),
    hidden_writer: isObject(raw.hidden_writer) ? nameOf(raw.hidden_writer) : null,
  });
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
  return { requests: body.requests.filter(isObject).map(toRequest), comments };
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
      headers: { Accept: "application/json", ...memberHeaders(token) },
    });
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError(logError("Prayer requests read failed", error, { route: ROUTE }), error);
  }
  const board = response.ok ? toPrayerBoard(await response.json().catch(() => null)) : null;
  if (!board) throw new ReadError(logError("Prayer requests read refused", { status: response.status }, { route: ROUTE }), { status: response.status });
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
      headers: { "Content-Type": "application/json", ...memberHeaders(token) },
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

type PrayerWrite = { path: string; method: "PATCH" | "DELETE"; body?: Json; action: string; route: string; requestId: string };

/**
 * Sends one write to a prayer route. Only `{ ok: true }` proves it: a sign-in
 * page that fetch followed a redirect to answers 200 too.
 */
async function sendPrayerWrite(client: SupabaseClient, write: PrayerWrite): Promise<WriteResult> {
  const context = { route: write.route, ids: { request: write.requestId } };
  let response: Response;
  try {
    const token = await accessToken(client);
    if (!token) return { ok: false, message: failureMessage(write.action, 401) };
    response = await fetch(webUrl(write.path), {
      method: write.method,
      headers: {
        Accept: "application/json",
        ...memberHeaders(token),
        ...(write.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(write.body ? { body: JSON.stringify(write.body) } : {}),
    });
  } catch (error) {
    logError("Prayer write failed", error, context);
    return { ok: false, message: failureMessage(write.action, "network") };
  }
  const answer: unknown = response.ok ? await response.json().catch(() => null) : null;
  if (isObject(answer) && answer.ok === true) return { ok: true };
  logError("Prayer write refused", { status: response.status }, context);
  return { ok: false, message: failureMessage(write.action, response.ok ? undefined : response.status) };
}

/** Only the request's author may; the route answers anyone else as if it were missing. */
export function setPrayerAnswered(client: SupabaseClient, groupId: string, requestId: string, answered: boolean): Promise<WriteResult> {
  return sendPrayerWrite(client, {
    path: `/g/${groupId}/prayer/requests/${requestId}`,
    method: "PATCH",
    body: { is_answered: answered },
    action: "save that",
    route: `${ROUTE}/[requestId]`,
    requestId,
  });
}

export function deletePrayerRequest(client: SupabaseClient, groupId: string, requestId: string): Promise<WriteResult> {
  return sendPrayerWrite(client, {
    path: `/g/${groupId}/prayer/requests/${requestId}`,
    method: "DELETE",
    action: "delete the request",
    route: `${ROUTE}/[requestId]`,
    requestId,
  });
}

export function deletePrayerComment(client: SupabaseClient, groupId: string, requestId: string, commentId: string): Promise<WriteResult> {
  return sendPrayerWrite(client, {
    path: `/g/${groupId}/prayer/requests/${requestId}/comments/${commentId}`,
    method: "DELETE",
    action: "delete the comment",
    route: `${ROUTE}/[requestId]/comments/[commentId]`,
    requestId,
  });
}

/**
 * The group's prayer team, or null when it is off, read as the member as the
 * web's prayer page reads it. A read error throws, so it never reads as "off"
 * and a request meant for the team never goes to the whole group.
 */
export async function readPrayerTeam(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<PrayerTeam | null> {
  const route = "/g/[groupId]/prayer/new";
  const { data: settings, error } = await client
    .from("group_settings")
    .select("prayer_team_id")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) throw new ReadError(logError("Prayer team read failed", error, { route, step: "group_settings" }), error);
  const teamId = (settings as { prayer_team_id: string | null } | null)?.prayer_team_id;
  if (!teamId) return null;
  const { data: team, error: teamError } = await client
    .from("teams")
    .select("id, name")
    .eq("org_id", viewer.orgId)
    .eq("id", teamId)
    .maybeSingle();
  if (teamError) throw new ReadError(logError("Prayer team read failed", teamError, { route, step: "teams" }), teamError);
  const row = team as { id: string; name: string } | null;
  return row ? { id: row.id, name: row.name } : null;
}
