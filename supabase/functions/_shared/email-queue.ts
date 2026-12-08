// The queued email run: sends each church's due rows from queued_emails,
// oldest first. A row is claimed before it is sent, so an overlapping firing
// skips it, and deleted once Resend accepts it. When Resend answers with its
// daily or monthly quota, the claimed rows wait for the next reset at
// 00:00 UTC and the firing stops sending; a church whose rows were not
// reached finds out on a later firing. A row still unsent at expires_at is
// deleted unsent.
//
// Every row is counted against its church's own daily cap as it is sent.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js
// import so it can be unit tested offline against the structural types.

import { chunk } from "./chunk.ts";
import { logError, logWarn } from "./log.ts";
import { forEachOrg, type Org, summarize } from "./orgs.ts";
import { type QuotaClient, reserveEmailQuota } from "./quota.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/** Rows one church sends in one firing at most. */
export const BATCH = 100;
/** Longer than any firing runs, so a claim this old has no firing behind it. */
export const STALE_CLAIM_MS = 10 * 60 * 1000;
/** Tries before a row Resend keeps refusing for another reason is dropped. */
export const MAX_ATTEMPTS = 5;
const IN_CHUNK = 100;

type QueryError = { message: string } | null;

export interface QueuedEmail {
  id: string;
  profile_id: string;
  /** The request body, as Resend's REST API spells it. */
  payload: Record<string, unknown>;
  idempotency_key: string;
  attempts: number;
}

export interface QueueChain<Row> extends PromiseLike<{ data: Row[] | null; error: QueryError }> {
  eq(column: string, value: unknown): QueueChain<Row>;
  in(column: string, values: readonly string[]): QueueChain<Row>;
  lt(column: string, value: string): QueueChain<Row>;
  lte(column: string, value: string): QueueChain<Row>;
  or(filters: string): QueueChain<Row>;
  order(column: string): QueueChain<Row>;
  limit(count: number): QueueChain<Row>;
  select(columns: string): QueueChain<Row>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface QueuedEmailsClient extends QuotaClient {
  from(table: "queued_emails"): {
    select(columns: string): QueueChain<{ id: string }>;
    update(
      values:
        | { claimed_at: string | null }
        | { claimed_at: null; send_after: string }
        | { claimed_at: null; attempts: number },
    ): QueueChain<QueuedEmail>;
    delete(): QueueChain<{ id: string }>;
  };
}

export interface QueuedEmailsSummary {
  orgs: number;
  sent: number;
  /** Rows Resend refused MAX_ATTEMPTS times, dropped unsent. */
  dropped: number;
  /** Rows past expires_at, deleted unsent. */
  expired: number;
  /** Rows moved to the next quota reset in this firing. */
  deferred: number;
  /** True when Resend answered with its quota in this firing. */
  quotaReached: boolean;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** A row nobody holds: never claimed, or claimed by a firing that has since stopped. */
function unclaimed(now: Date): string {
  const stale = new Date(now.getTime() - STALE_CLAIM_MS).toISOString();
  return `claimed_at.is.null,claimed_at.lt."${stale}"`;
}

export async function runQueuedEmails(
  supabase: QueuedEmailsClient,
  orgs: Org[],
  deps: {
    now: Date;
    /** Sends one row's payload under its idempotency key. */
    send(email: QueuedEmail): Promise<SendOutcome>;
    remainingMs?: () => number;
  },
): Promise<QueuedEmailsSummary> {
  const nowIso = deps.now.toISOString();
  let stopped = false;
  let quotaReached = false;
  let dropped = 0;
  let expired = 0;
  let deferred = 0;

  const results = await forEachOrg(orgs, async (org) => {
    const { data: gone, error: expireError } = await supabase.from("queued_emails")
      .delete()
      .eq("org_id", org.id)
      .lt("expires_at", nowIso)
      .select("id");
    if (expireError) logError("queued_emails expiry failed", expireError, { ids: { org: org.id } });
    if (expireError) throw new Error(`queued_emails expiry failed: ${expireError.message}`);
    if (gone?.length) {
      expired += gone.length;
      logWarn("queued emails expired unsent", undefined, { ids: { org: org.id, n: gone.length } });
    }

    if (stopped || (deps.remainingMs && deps.remainingMs() <= 0)) return { sent: 0, sendFailures: 0 };

    const { data: due, error: dueError } = await supabase.from("queued_emails")
      .select("id")
      .eq("org_id", org.id)
      .lte("send_after", nowIso)
      .or(unclaimed(deps.now))
      .order("created_at")
      .limit(BATCH);
    if (dueError) logError("queued_emails read failed", dueError, { ids: { org: org.id } });
    if (dueError) throw new Error(`queued_emails read failed: ${dueError.message}`);
    const ids = (due ?? []).map((row) => row.id);
    if (!ids.length) return { sent: 0, sendFailures: 0 };

    // The unclaimed filter is evaluated again here, so a concurrent firing
    // that claimed a row first keeps it.
    const { data: claimed, error: claimError } = await supabase.from("queued_emails")
      .update({ claimed_at: nowIso })
      .eq("org_id", org.id)
      .in("id", ids)
      .or(unclaimed(deps.now))
      .select("id, profile_id, payload, idempotency_key, attempts");
    if (claimError) logError("queued_emails claim failed", claimError, { ids: { org: org.id } });
    if (claimError) throw new Error(`queued_emails claim failed: ${claimError.message}`);
    const position = new Map(ids.map((id, i) => [id, i]));
    const rows = [...(claimed ?? [])].sort((a, b) => position.get(a.id)! - position.get(b.id)!);

    let sent = 0;
    let sendFailures = 0;
    const release: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (stopped || (deps.remainingMs && deps.remainingMs() <= 0)) {
        release.push(...rows.slice(i).map((r) => r.id));
        break;
      }
      if (!(await reserveEmailQuota(supabase, org.id, 1))) {
        logWarn("daily email cap reached, leaving queued emails for a later firing", undefined, {
          ids: { org: org.id, left: rows.length - i },
        });
        release.push(...rows.slice(i).map((r) => r.id));
        break;
      }

      let outcome: SendOutcome;
      try {
        outcome = await deps.send(row);
      } catch (err) {
        logError("queued email send threw", err, { ids: { org: org.id, profile: row.profile_id } });
        outcome = "retry";
      }

      if (outcome === "sent") {
        sent++;
        // A row left behind by a failed delete is sent again by a later
        // firing under the same key, which Resend answers without a second email.
        const { error } = await supabase.from("queued_emails").delete().eq("org_id", org.id).eq("id", row.id);
        if (error) logError("queued_emails delete failed", error, { ids: { org: org.id, profile: row.profile_id } });
        continue;
      }

      if (outcome === "quota") {
        stopped = true;
        quotaReached = true;
        const rest = rows.slice(i).map((r) => r.id);
        const sendAfter = nextQuotaReset(deps.now).toISOString();
        for (const part of chunk(rest, IN_CHUNK)) {
          const { error } = await supabase.from("queued_emails")
            .update({ claimed_at: null, send_after: sendAfter })
            .eq("org_id", org.id)
            .in("id", part);
          if (error) logError("queued_emails defer failed", error, { ids: { org: org.id } });
        }
        deferred += rest.length;
        logWarn("email quota reached, queued emails wait for the next reset", undefined, {
          ids: { org: org.id, n: rest.length },
        });
        break;
      }

      if (outcome === "rate_limited") {
        stopped = true;
        release.push(...rows.slice(i).map((r) => r.id));
        break;
      }

      sendFailures++;
      if (row.attempts + 1 >= MAX_ATTEMPTS) {
        const { error } = await supabase.from("queued_emails").delete().eq("org_id", org.id).eq("id", row.id);
        if (error) logError("queued_emails drop failed", error, { ids: { org: org.id, profile: row.profile_id } });
        else dropped++;
        logError("queued email dropped after repeated refusals", undefined, {
          ids: { org: org.id, profile: row.profile_id, attempts: row.attempts + 1 },
        });
      } else {
        const { error } = await supabase.from("queued_emails")
          .update({ claimed_at: null, attempts: row.attempts + 1 })
          .eq("org_id", org.id)
          .eq("id", row.id);
        if (error) logError("queued_emails release failed", error, { ids: { org: org.id, profile: row.profile_id } });
      }
    }

    // A release that fails leaves the claim to go stale and be taken over.
    for (const part of chunk(release, IN_CHUNK)) {
      const { error } = await supabase.from("queued_emails").update({ claimed_at: null }).eq("org_id", org.id).in("id", part);
      if (error) logError("queued_emails release failed", error, { ids: { org: org.id } });
    }
    return { sent, sendFailures };
  });

  const summary = summarize(results);
  return {
    orgs: summary.orgs,
    sent: summary.emailsSent,
    dropped,
    expired,
    deferred,
    quotaReached,
    failed: summary.failed,
    failedItems: summary.failedItems,
  };
}
