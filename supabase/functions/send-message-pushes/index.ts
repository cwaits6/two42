// Supabase Edge Function: send-message-pushes
//
// Pushes one new message to the phones of the people who read its
// conversation, but its sender and those who muted it. Called by the
// mls_messages_push trigger (supabase/migrations/20261231020000_message_pushes.sql)
// over pg_net, once for each row its sender marked worth a notification, with
// that row's id and org and nothing else. See _shared/message-pushes.ts.
//
// Runs with the service key (BYPASSRLS), so tenant isolation lives in the
// query text: every query filters on the org the trigger sent, which must be
// the row's own.

// Pinned exactly, as in send-event-reminders: bump both together.
import { createClient } from "npm:@supabase/supabase-js@2.110.9";
import { serviceKeyCallerOnly } from "../_shared/caller-auth.ts";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import { type MessagePushesClient, parseRequest, runMessagePush } from "../_shared/message-pushes.ts";
import { resolveServiceKey } from "../_shared/service-key.ts";
import { logError, logInfo } from "../_shared/log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SECRET_KEY = resolveServiceKey();
// Optional: Expo accepts unauthenticated sends unless the project requires
// an access token.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") || undefined;
// Inside the 30 s pg_net timeout the trigger sets.
const DEADLINE_MS = 25_000;

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(serviceKeyCallerOnly(async (req) => {
  const request = parseRequest(await req.json().catch(() => null));
  if (!request) return json({ error: "expected a message_id and an org_id" }, 400);
  try {
    const startedAt = Date.now();
    const remainingMs = () => DEADLINE_MS - (Date.now() - startedAt);
    const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY);
    // Cast: a structural check of the full client trips TS2589 (excessively
    // deep instantiation), as in send-event-reminders.
    const pusher = createExpoPusher(supabase as unknown as PushDevicesClient, {
      accessToken: EXPO_ACCESS_TOKEN,
      remainingMs,
    });
    const outcome = await runMessagePush(supabase as unknown as MessagePushesClient, request, { pusher });
    await pusher.finish();
    const failed = pusher.totals.failed > 0 || pusher.totals.unknown > 0;
    // Ids and counts only: the row is ciphertext, and the push holds nothing else.
    logInfo("message push", {
      route: "send-message-pushes",
      ids: {
        org: request.orgId,
        message: request.messageId,
        recipients: outcome.recipients,
        pushed: pusher.totals.sent,
        pushesFailed: pusher.totals.failed,
        pushesUnconfirmed: pusher.totals.unknown,
        phonesForgotten: pusher.totals.forgotten,
      },
      ...(outcome.skipped ? { step: outcome.skipped } : {}),
    });
    return json({ skipped: outcome.skipped ?? null, recipients: outcome.recipients, pushes: pusher.totals }, failed ? 500 : 200);
  } catch (err) {
    logError("message push aborted before completion", err, {
      route: "send-message-pushes",
      ids: { org: request.orgId, message: request.messageId },
    });
    return json({ error: "message push failed" }, 500);
  }
}));
