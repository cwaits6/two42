// An email Resend refuses for its daily or monthly quota waits in
// queued_emails and goes out after the next reset at 00:00 UTC, sent by
// send-announcement-pushes (supabase/functions/_shared/email-queue.ts).
// Callers stop calling Resend once it answers with its quota and queue the
// rest of their list with the refused one.

import { randomUUID } from "node:crypto";
import type { CreateEmailOptions, ErrorResponse } from "resend";
import { logError } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/server";
import { isQuotaError, nextQuotaReset } from "@/supabase/functions/_shared/rate-limit";

/** A queued email still unsent after this long is dropped. */
export const QUEUED_EMAIL_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

/** Resend refused a send for its quota; `payload` is the email it refused. */
export class EmailQuotaReached extends Error {
  constructor(readonly payload: CreateEmailOptions) {
    super("Resend's email quota was reached");
    this.name = "EmailQuotaReached";
  }
}

export function isQuotaRefusal(error: ErrorResponse | null): boolean {
  return !!error && isQuotaError(error.name);
}

export interface EmailToQueue {
  profileId: string;
  payload: CreateEmailOptions;
}

/** The request body as Resend's REST API spells it, which the edge function sends as is. */
function restPayload(p: CreateEmailOptions): Record<string, unknown> {
  return {
    from: p.from,
    to: p.to,
    subject: p.subject,
    ...("html" in p && p.html ? { html: p.html } : {}),
    ...("text" in p && p.text ? { text: p.text } : {}),
    ...(p.replyTo ? { reply_to: p.replyTo } : {}),
  };
}

/**
 * Keeps the emails to send after the next quota reset, and answers how many
 * were kept: all of them, or none when the insert failed (logged). `orgId`
 * must come from an anchor the caller already validated.
 */
export async function queueForNextReset(
  orgId: string,
  emails: EmailToQueue[],
  opts: { now?: Date; expiresAt?: Date } = {},
): Promise<number> {
  if (emails.length === 0) return 0;
  const now = opts.now ?? new Date();
  const sendAfter = nextQuotaReset(now);
  const latest = new Date(now.getTime() + QUEUED_EMAIL_EXPIRY_MS);
  // An expiry before the reset would be deleted unsent, so it is never earlier.
  const expiresAt = opts.expiresAt && opts.expiresAt < latest ? opts.expiresAt : latest;
  if (expiresAt <= sendAfter) return 0;
  try {
    const service = await createServiceClient();
    const { error } = await service.from("queued_emails").insert(
      emails.map((e) => ({
        org_id: orgId,
        profile_id: e.profileId,
        payload: restPayload(e.payload),
        idempotency_key: `queued/${randomUUID()}`,
        send_after: sendAfter.toISOString(),
        expires_at: expiresAt.toISOString(),
      })),
    );
    if (error) {
      logError("Failed to queue emails for after the quota resets", error, { ids: { org: orgId, n: emails.length } });
      return 0;
    }
    return emails.length;
  } catch (err) {
    logError("Queueing emails for after the quota resets threw", err, { ids: { org: orgId, n: emails.length } });
    return 0;
  }
}
