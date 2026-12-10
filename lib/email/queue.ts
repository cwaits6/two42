// Resend's quota belongs to the platform's one account. Once it is reached,
// sendEmail() keeps every email in queued_emails instead, and
// send-announcement-pushes sends them after the next reset at 00:00 UTC
// (supabase/functions/_shared/email-queue.ts). A monthly quota is tried again
// after each daily reset until it lifts.

import { randomUUID } from "node:crypto";
import type { CreateEmailOptions } from "resend";
import { logError } from "@/lib/log";
import { createServiceClient } from "@/lib/supabase/server";
import { nextQuotaReset } from "@/supabase/functions/_shared/rate-limit";

/**
 * A queued email still unsent after this long is dropped: past a monthly
 * reset, so an email kept for the monthly quota still goes out.
 */
export const QUEUED_EMAIL_EXPIRY_MS = 35 * 24 * 60 * 60 * 1000;

export interface QueueTarget {
  /** From an anchor the caller already validated; never a request header or body field. */
  orgId: string;
  /** The recipient's profile, so the row goes when their account does; null for someone without one. */
  profileId?: string | null;
  /** When the email is no use any more, such as the last date it asks about. */
  expiresAt?: Date;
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
    ...(p.cc ? { cc: p.cc } : {}),
    ...(p.bcc ? { bcc: p.bcc } : {}),
    ...(p.headers ? { headers: p.headers } : {}),
    ...(p.attachments?.length
      ? {
          attachments: p.attachments.map((a) => ({
            filename: a.filename,
            content:
              typeof a.content === "string" || a.content === undefined
                ? a.content
                : Buffer.from(a.content as Uint8Array).toString("base64"),
          })),
        }
      : {}),
  };
}

/**
 * Keeps one email to send after the next quota reset. Answers false, having
 * logged why, when it could not be kept: the insert failed, or the email
 * lapses before the reset.
 */
export async function queueForNextReset(
  payload: CreateEmailOptions,
  target: QueueTarget,
  now: Date = new Date(),
): Promise<boolean> {
  const sendAfter = nextQuotaReset(now);
  const latest = new Date(now.getTime() + QUEUED_EMAIL_EXPIRY_MS);
  const expiresAt = target.expiresAt && target.expiresAt < latest ? target.expiresAt : latest;
  if (expiresAt <= sendAfter) {
    logError("Email over the quota lapses before the reset, not queued", undefined, { ids: { org: target.orgId } });
    return false;
  }
  try {
    const service = await createServiceClient();
    const { error } = await service.from("queued_emails").insert({
      org_id: target.orgId,
      profile_id: target.profileId ?? null,
      payload: restPayload(payload),
      idempotency_key: `queued/${randomUUID()}`,
      send_after: sendAfter.toISOString(),
      expires_at: expiresAt.toISOString(),
    });
    if (error) {
      logError("Failed to queue an email for after the quota resets", error, { ids: { org: target.orgId } });
      return false;
    }
    return true;
  } catch (err) {
    logError("Queueing an email for after the quota resets threw", err, { ids: { org: target.orgId } });
    return false;
  }
}
