// One message's push. The trigger on mls_messages calls send-message-pushes
// with the id and org of each row its sender marked worth a notification;
// this reads that row and the people message_push_recipients() names, and
// pushes the encrypted row to their phones with Messages on. The server holds
// no text, author name or mention to put in a push: the phone opens the row
// and writes those itself, and shows "New message" when it can't.
//
// Runs on the service key, so every chain here carries the org_id of the
// request, which must also be the row's: a row in another church is not
// found. Deliberately free of any supabase-js import so it can be unit tested
// offline against the structural types below.

import type { ExpoPusher, PushNotice, PushResult } from "./expo-push.ts";
import { logError } from "./log.ts";

/** PostgREST truncates a response at max_rows without an error. */
const PAGE = 1000;
// APNs takes 4096 bytes a notification. A longer row is left out, and the
// phone shows the fallback text.
export const CIPHERTEXT_MAX_BASE64 = 2800;
export const FALLBACK_BODY = "New message";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type QueryError = { message: string } | null;

export interface MessageRow {
  id: string;
  conversation_id: string;
  seq: number;
  content_type: string;
  notify: boolean;
  /** A bytea as PostgREST returns it: `\x` and hex. */
  ciphertext: string;
}

interface RowChain {
  eq(column: string, value: unknown): RowChain;
  maybeSingle(): PromiseLike<{ data: MessageRow | null; error: QueryError }>;
}

interface RecipientsChain extends PromiseLike<{ data: Array<{ profile_id: string }> | null; error: QueryError }> {
  gt(column: string, value: string): RecipientsChain;
  order(column: string): RecipientsChain;
  limit(count: number): RecipientsChain;
}

/** The narrow slice of the Supabase client this module needs. */
export interface MessagePushesClient {
  from(table: "mls_messages"): { select(columns: string): RowChain };
  rpc(fn: "message_push_recipients", args: { _message_id: string; _org_id: string }): RecipientsChain;
}

export interface MessagePushRequest {
  messageId: string;
  orgId: string;
}

/** The request the trigger sends, or null for anything else. */
export function parseRequest(body: unknown): MessagePushRequest | null {
  if (!body || typeof body !== "object") return null;
  const { message_id: messageId, org_id: orgId } = body as Record<string, unknown>;
  if (typeof messageId !== "string" || !UUID.test(messageId)) return null;
  if (typeof orgId !== "string" || !UUID.test(orgId)) return null;
  return { messageId, orgId };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A bytea read through PostgREST, as base64; null when it isn't one. */
export function byteaToBase64(value: string): string | null {
  if (!/^\\x([0-9a-fA-F]{2})*$/.test(value)) return null;
  const bytes: number[] = [];
  for (let at = 2; at < value.length; at += 2) bytes.push(parseInt(value.slice(at, at + 2), 16));
  let out = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const [a, b, c] = [bytes[at], bytes[at + 1], bytes[at + 2]];
    out += BASE64[a >> 2];
    out += BASE64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : BASE64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : BASE64[c & 63];
  }
  return out;
}

/**
 * The notification for one reader. It reads "New message" until the phone
 * opens the row; the conversation id groups a conversation's pushes on the
 * phone and opens it when tapped. A phone whose sign-in has ended gets no
 * row to open, so it can only show "New message".
 */
export function messageNotice(row: MessageRow, profileId: string, ciphertext: string | null): PushNotice {
  const signedOutData = { kind: "message" as const, conversationId: row.conversation_id, seq: Number(row.seq) };
  return {
    profileId,
    title: "",
    body: FALLBACK_BODY,
    data: {
      ...signedOutData,
      ...(ciphertext && ciphertext.length <= CIPHERTEXT_MAX_BASE64 ? { ciphertext } : {}),
    },
    signedOutData,
    mutableContent: true,
    threadId: row.conversation_id,
  };
}

export interface MessagePushOutcome {
  /** Why nothing was pushed: no such row in this church, or a row not marked. */
  skipped?: "missing" | "unmarked";
  recipients: number;
  pushed: PushResult;
}

async function readRecipients(supabase: MessagePushesClient, request: MessagePushRequest): Promise<string[]> {
  const people: string[] = [];
  let after: string | null = null;
  for (;;) {
    let query = supabase.rpc("message_push_recipients", { _message_id: request.messageId, _org_id: request.orgId });
    if (after !== null) query = query.gt("profile_id", after);
    const { data, error } = await query.order("profile_id").limit(PAGE);
    if (error) logError("message_push_recipients failed", error, { ids: { org: request.orgId, message: request.messageId } });
    if (error) throw new Error(`message_push_recipients failed: ${error.message}`);
    const page = data ?? [];
    people.push(...page.map((r) => r.profile_id));
    if (page.length === 0) return people;
    after = page[page.length - 1].profile_id;
  }
}

export async function runMessagePush(
  supabase: MessagePushesClient,
  request: MessagePushRequest,
  deps: { pusher: ExpoPusher },
): Promise<MessagePushOutcome> {
  const none: PushResult = { sent: 0, failed: 0, unknown: 0 };
  const { data: row, error } = await supabase
    .from("mls_messages")
    .select("id, conversation_id, seq, content_type, notify, ciphertext")
    .eq("id", request.messageId)
    .eq("org_id", request.orgId)
    .maybeSingle();
  if (error) logError("mls_messages query failed", error, { ids: { org: request.orgId, message: request.messageId } });
  if (error) throw new Error(`mls_messages query failed: ${error.message}`);
  if (!row) return { skipped: "missing", recipients: 0, pushed: none };
  if (row.content_type !== "application" || !row.notify) return { skipped: "unmarked", recipients: 0, pushed: none };

  const people = await readRecipients(supabase, request);
  const ciphertext = byteaToBase64(row.ciphertext);
  const pushed = await deps.pusher.push(
    request.orgId,
    "messages",
    people.map((profileId) => messageNotice(row, profileId, ciphertext)),
  );
  return { recipients: people.length, pushed };
}
