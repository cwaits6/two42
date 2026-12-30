// The "passkey added" emails: one for every passkey added to a sign-in
// account, queued by the trigger on auth.webauthn_credentials so that whoever
// added it, the account's owner hears of it.
//
// About the two42 account and not a church, so it is sent as two42, and
// neither call has an org to name. Free of any supabase-js import so it can be
// unit tested offline against the structural types.

import { type RenderedEmail } from "./email-html.ts";
import { logError, logWarn } from "./log.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import type { ResendSend } from "./resend.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/** Notices one firing takes at most. */
export const PASSKEY_NOTICE_BATCH = 50;

type QueryError = { message: string } | null;

export interface PasskeyNotice {
  id: string;
  user_id: string;
  email: string;
}

/** The narrow slice of the Supabase client this module needs. */
export interface PasskeyNoticesClient {
  rpc(fn: "passkey_notices_claim", args: { _limit: number }): PromiseLike<{ data: PasskeyNotice[] | null; error: QueryError }>;
  rpc(
    fn: "passkey_notice_settle",
    args: { _id: string; _outcome: "sent" | "retry" | "later"; _send_after?: string },
  ): PromiseLike<{ data: unknown; error: QueryError }>;
}

export interface PasskeyNoticesSummary {
  sent: number;
  /** Refused by Resend, and tried again after a wait. */
  refused: number;
  /** Left for a later firing without counting a try. */
  waiting: number;
  /** The claim itself failed, so nothing was tried. */
  failed: boolean;
}

/** The key under which Resend deduplicates the email about one passkey. */
export function passkeyNoticeIdempotencyKey(noticeId: string): string {
  return `passkey-added/${noticeId}`;
}

export async function runPasskeyNotices(
  supabase: PasskeyNoticesClient,
  deps: {
    now: Date;
    /** The platform's own From header. */
    from: string;
    email: RenderedEmail;
    send(send: Omit<ResendSend, "apiKey">): Promise<SendOutcome>;
    remainingMs?: () => number;
  },
): Promise<PasskeyNoticesSummary> {
  const summary: PasskeyNoticesSummary = { sent: 0, refused: 0, waiting: 0, failed: false };
  // org-anchor: a sign-in account's own notice; an account can have no church, and the function answers only auth.users ids and addresses.
  const { data, error } = await supabase.rpc("passkey_notices_claim", { _limit: PASSKEY_NOTICE_BATCH });
  if (error) {
    logError("passkey_notices_claim failed", error);
    return { ...summary, failed: true };
  }

  const settle = async (notice: PasskeyNotice, outcome: "sent" | "retry" | "later", sendAfter?: Date) => {
    // org-anchor: settles the notice the claim above answered, by its own id.
    const { error } = await supabase.rpc("passkey_notice_settle", {
      _id: notice.id,
      _outcome: outcome,
      ...(sendAfter ? { _send_after: sendAfter.toISOString() } : {}),
    });
    // The claim goes stale, and a repeat goes under the same key, which Resend answers without a second email.
    if (error) logError("passkey_notice_settle failed", error, { ids: { profile: notice.user_id } });
  };

  let stopped: { until?: Date } | null = null;
  for (const notice of data ?? []) {
    if (!stopped && deps.remainingMs && deps.remainingMs() <= 0) stopped = {};
    if (stopped) {
      summary.waiting++;
      await settle(notice, "later", stopped.until);
      continue;
    }
    let outcome: SendOutcome;
    try {
      outcome = await deps.send({
        refId: notice.user_id,
        idempotencyKey: passkeyNoticeIdempotencyKey(notice.id),
        payload: { from: deps.from, to: notice.email, subject: deps.email.subject, html: deps.email.html },
      });
    } catch (err) {
      logError("passkey email send threw", err, { ids: { profile: notice.user_id } });
      outcome = "retry";
    }
    if (outcome === "sent") {
      summary.sent++;
      await settle(notice, "sent");
    } else if (outcome === "retry") {
      summary.refused++;
      await settle(notice, "retry");
    } else {
      stopped = outcome === "quota" ? { until: nextQuotaReset(deps.now) } : {};
      summary.waiting++;
      await settle(notice, "later", stopped.until);
      if (outcome === "quota") logWarn("email quota reached, passkey emails wait for the next reset");
    }
  }
  return summary;
}
