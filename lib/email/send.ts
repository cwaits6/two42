// Every email the app sends goes through sendEmail(). When Resend answers a
// rate limit, the same request goes again after the wait Resend states, under
// the same idempotency key, so Resend sends it once however many tries it
// takes. When to try again is decided in supabase/functions/_shared/rate-limit.ts,
// which the edge functions share.
//
// When Resend answers with its daily or monthly quota, the email is kept in
// queued_emails and goes out after the next reset (lib/email/queue.ts). The
// quota is the whole platform's, so once one send meets it, this server
// instance keeps every later email too, without asking Resend, until the reset.
//
// A recipient at a domain that takes no mail, such as example.test, is left
// out. An email with no other recipient counts as sent, as it would if Resend
// took it and it bounced.

import { randomUUID } from "node:crypto";
import { Resend, type CreateEmailOptions, type ErrorResponse } from "resend";
import { deliverable } from "@/supabase/functions/_shared/reserved-address";
import { isQuotaError, nextQuotaReset, rateLimitWaitMs } from "@/supabase/functions/_shared/rate-limit";
import { queueForNextReset, type QueueTarget } from "@/lib/email/queue";

export interface SendDeps {
  emails?: Pick<Resend["emails"], "send">;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  keep?: typeof queueForNextReset;
  /** Until when (epoch ms) Resend's quota is known to be used up. */
  gate?: { until: number };
  /** Resend sends one email per key within 24 hours; set it when two requests may send the same email. */
  idempotencyKey?: string;
  /** When (epoch ms) the caller's request runs out: no wait or answer is awaited past it. */
  until?: number;
}

export interface SendResult {
  /** Resend's last answer, or null once the email is sent or kept. */
  error: ErrorResponse | null;
  /** True when the email was kept to send after the quota resets. */
  queued?: true;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const instanceGate = { until: 0 };

/** The error for an email Resend had not answered about by `until`, which it may still send. */
export const OUT_OF_TIME: ErrorResponse = { name: "application_error", message: "No time left to hear from Resend", statusCode: null };

async function within<T>(answer: Promise<T>, ms: number): Promise<T | { error: ErrorResponse; headers: null }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ error: ErrorResponse; headers: null }>((resolve) => {
    timer = setTimeout(() => resolve({ error: OUT_OF_TIME, headers: null }), ms);
  });
  try {
    return await Promise.race([answer, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends one email. With `queue`, an email over Resend's quota is kept for
 * after the reset and answers { error: null, queued: true }; without it, or
 * when it could not be kept, the quota refusal is the error.
 */
export async function sendEmail(
  email: CreateEmailOptions,
  opts: SendDeps & { queue?: QueueTarget } = {},
): Promise<SendResult> {
  const to = deliverable(email.to) as CreateEmailOptions["to"] | null;
  if (to === null) return { error: null };
  const payload: CreateEmailOptions = { ...email, to };

  const now = opts.now ?? (() => new Date());
  const keep = opts.keep ?? queueForNextReset;
  const gate = opts.gate ?? instanceGate;

  const kept = async (error: ErrorResponse): Promise<SendResult> => {
    if (opts.queue && (await keep(payload, opts.queue, now()))) return { error: null, queued: true };
    return { error };
  };

  // An email with nowhere to wait still tries, in case the plan has been raised.
  if (opts.queue && now().getTime() < gate.until) {
    return kept({ name: "daily_quota_exceeded", message: "Resend's quota is used up until the reset", statusCode: 429 });
  }

  const emails = opts.emails ?? new Resend(process.env.RESEND_API_KEY).emails;
  const sleep = opts.sleep ?? pause;
  const idempotencyKey = opts.idempotencyKey ?? randomUUID();
  for (let attempt = 1; ; attempt++) {
    const answer = emails.send(payload, { idempotencyKey });
    const { error, headers } = await (opts.until === undefined ? answer : within(answer, opts.until - now().getTime()));
    if (!error) return { error: null };
    if (isQuotaError(error.name)) {
      gate.until = nextQuotaReset(now()).getTime();
      return kept(error);
    }
    const wait = rateLimitWaitMs(attempt, {
      status: error.statusCode,
      name: error.name,
      retryAfter: headers?.["retry-after"] ?? null,
    });
    if (wait === null || (opts.until !== undefined && now().getTime() + wait >= opts.until)) return { error };
    await sleep(wait);
  }
}

/** sendEmail()'s options to queue an email over the quota under the branding's org; none when no org resolved. */
export function queueUnder(
  branding: { orgId?: string },
  target: Omit<QueueTarget, "orgId"> = {},
): { queue?: QueueTarget } {
  return branding.orgId ? { queue: { orgId: branding.orgId, ...target } } : {};
}
