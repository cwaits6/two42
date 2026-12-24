// The queued email run: sends each church's due rows from queued_emails,
// oldest first. A row is claimed before it is sent, so an overlapping firing
// skips it, and deleted once Resend accepts it. Resend's quota is the whole
// platform's, so when it answers with its daily or monthly quota, the claimed
// rows wait for the next reset at 00:00 UTC and the firing stops sending for
// every church; a church whose rows were not reached finds out on a later
// firing. An event email is checked against the date and the answers again
// first; one for a cancelled date is left in the queue, and goes after a
// restore or lapses. A row still unsent at expires_at is deleted unsent.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js
// import so it can be unit tested offline against the structural types.

import { chunk } from "./chunk.ts";
import { type EventDateOnClient, eventDateIsOn } from "./event-date-on.ts";
import { logError, logWarn } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, summarize } from "./orgs.ts";
import { nextQuotaReset } from "./rate-limit.ts";
import { type ResendSend, sendThroughResend } from "./resend.ts";
import type { SendOutcome } from "./serving-hourly.ts";

/**
 * A queued email still unsent after this long is dropped: past a monthly
 * reset, so an email kept for the monthly quota still goes out. Mirrored by
 * lib/email/queue.ts.
 */
export const QUEUED_EMAIL_EXPIRY_MS = 35 * 24 * 60 * 60 * 1000;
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
  profile_id: string | null;
  /** The request body, as Resend's REST API spells it. */
  payload: Record<string, unknown>;
  idempotency_key: string;
  attempts: number;
  /** The event and the date an event email is about; null on any other email. */
  event_id: string | null;
  event_date: string | null;
}

export interface QueueChain<Row> extends PromiseLike<{ data: Row[] | null; error: QueryError }> {
  eq(column: string, value: unknown): QueueChain<Row>;
  in(column: string, values: readonly string[]): QueueChain<Row>;
  lt(column: string, value: string): QueueChain<Row>;
  or(filters: string): QueueChain<Row>;
  select(columns: string): QueueChain<Row>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface QueuedEmailsClient extends EventDateOnClient {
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
  rpc(
    fn: "queued_emails_due",
    args: { _org_id: string; _now: string; _stale_before: string; _limit: number },
  ): PromiseLike<{ data: Array<{ id: string }> | null; error: QueryError }>;
  rpc(...args: Parameters<EventDateOnClient["rpc"]>): ReturnType<EventDateOnClient["rpc"]>;
  rpc(
    fn: "queued_event_emails_prune",
    args: { _org_id: string },
  ): PromiseLike<{ data: number | null; error: QueryError }>;
}

export interface QueuedEmailsSummary {
  orgs: number;
  sent: number;
  /** Rows Resend refused MAX_ATTEMPTS times, dropped unsent. */
  dropped: number;
  /** Rows past expires_at, deleted unsent. */
  expired: number;
  /** Event emails deleted unsent because they no longer hold: an answer came, or the date is deleted. */
  outdated: number;
  /** Rows moved to the next quota reset in this firing. */
  deferred: number;
  /** True when Resend answered with its quota in this firing. */
  quotaReached: boolean;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** A row nobody holds: never claimed, or claimed by a firing that has since stopped. */
function unclaimed(staleBefore: string): string {
  return `claimed_at.is.null,claimed_at.lt."${staleBefore}"`;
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
  const staleBefore = new Date(deps.now.getTime() - STALE_CLAIM_MS).toISOString();
  let stopped = false;
  let quotaReached = false;
  let dropped = 0;
  let expired = 0;
  let outdated = 0;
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

    // Before the read, so an email that no longer holds is never claimed. When
    // it fails nothing of the church's goes out: a later firing tries again.
    const { data: pruned, error: pruneError } = await supabase.rpc("queued_event_emails_prune", { _org_id: org.id });
    if (pruneError) logError("queued_event_emails_prune failed", pruneError, { ids: { org: org.id } });
    if (pruneError) throw new Error(`queued_event_emails_prune failed: ${pruneError.message}`);
    outdated += pruned ?? 0;

    const { data: due, error: dueError } = await supabase.rpc("queued_emails_due", {
      _org_id: org.id,
      _now: nowIso,
      _stale_before: staleBefore,
      _limit: BATCH,
    });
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
      .or(unclaimed(staleBefore))
      .select("id, profile_id, payload, idempotency_key, attempts, event_id, event_date");
    if (claimError) logError("queued_emails claim failed", claimError, { ids: { org: org.id } });
    if (claimError) throw new Error(`queued_emails claim failed: ${claimError.message}`);
    const position = new Map(ids.map((id, i) => [id, i]));
    const rows = [...(claimed ?? [])].sort((a, b) => position.get(a.id)! - position.get(b.id)!);

    let sent = 0;
    let sendFailures = 0;
    const release: string[] = [];
    const itemFailures: ItemFailure[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (stopped || (deps.remainingMs && deps.remainingMs() <= 0)) {
        release.push(...rows.slice(i).map((r) => r.id));
        break;
      }

      // A host can cancel the date after the claim. Released, not refused: the
      // row keeps its tries.
      if (row.event_id && row.event_date) {
        let isOn = false;
        try {
          isOn = await eventDateIsOn(supabase, org.id, row.event_id, row.event_date);
        } catch (err) {
          itemFailures.push({ item: row.id, error: err instanceof Error ? err.message : String(err) });
        }
        if (!isOn) {
          release.push(row.id);
          continue;
        }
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
    return { sent, sendFailures, itemFailures };
  });

  const summary = summarize(results);
  return {
    orgs: summary.orgs,
    sent: summary.emailsSent,
    dropped,
    expired,
    outdated,
    deferred,
    quotaReached,
    failed: summary.failed,
    failedItems: summary.failedItems,
  };
}

/** The slice of the Supabase client sendOrKeep() needs. */
export interface KeepClient {
  from(table: "queued_emails"): {
    upsert(
      values: {
        org_id: string;
        profile_id: string | null;
        payload: Record<string, unknown>;
        idempotency_key: string;
        send_after: string;
        expires_at: string;
        event_id?: string;
        event_date?: string;
        event_message?: string;
        event_about?: string[];
      },
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<{ error: QueryError }>;
  };
}

/** What an event email is about, so a kept one is checked again before it goes. */
export interface EventEmail {
  eventId: string;
  occurrenceDate: string;
  message: "reminder" | "request" | "household";
  /** The people without an account it names. */
  about: string[];
}

/** Set once Resend answers with its quota in a firing: it holds for every church. */
export interface QuotaGate {
  reached: boolean;
}

/**
 * Sends one email, or keeps it in queued_emails for after the next quota
 * reset once Resend's quota is reached: answers "sent" for a kept email, so
 * the caller records it as done. One that lapses before the reset answers
 * "retry", so the emails after it are still kept; one that could not be kept
 * answers "quota". `orgId` must be the org the caller's read resolved. An email
 * about an event names it in `event`, so it waits while that date is cancelled.
 */
export async function sendOrKeep(
  supabase: KeepClient,
  email: ResendSend & { orgId: string; profileId: string | null; expiresAt?: Date; event?: EventEmail },
  deps: {
    now: Date;
    gate: QuotaGate;
    send?: (send: ResendSend) => Promise<SendOutcome>;
  },
): Promise<SendOutcome> {
  if (!deps.gate.reached) {
    const outcome = await (deps.send ?? sendThroughResend)(email);
    if (outcome !== "quota") return outcome;
    deps.gate.reached = true;
  }
  const sendAfter = nextQuotaReset(deps.now);
  const latest = new Date(deps.now.getTime() + QUEUED_EMAIL_EXPIRY_MS);
  const expiresAt = email.expiresAt && email.expiresAt < latest ? email.expiresAt : latest;
  if (expiresAt <= sendAfter) {
    logWarn("email over the quota lapses before the reset, not queued", undefined, {
      ids: { org: email.orgId, profile: email.refId },
    });
    return "retry";
  }
  const { error } = await supabase.from("queued_emails").upsert(
    {
      org_id: email.orgId,
      profile_id: email.profileId,
      payload: email.payload,
      // A retried reminder carries the same key, so it is kept once.
      idempotency_key: email.idempotencyKey ?? `queued/${crypto.randomUUID()}`,
      send_after: sendAfter.toISOString(),
      expires_at: expiresAt.toISOString(),
      ...(email.event
        ? {
          event_id: email.event.eventId,
          event_date: email.event.occurrenceDate,
          event_message: email.event.message,
          event_about: email.event.about,
        }
        : {}),
    },
    { onConflict: "idempotency_key", ignoreDuplicates: true },
  );
  if (error) {
    logError("queueing an email over the quota failed", error, { ids: { org: email.orgId, profile: email.refId } });
    return "quota";
  }
  return "sent";
}

/** The last second of a local date in `zone`, as an instant. */
export function endOfLocalDay(date: string, zone: string): Date {
  const utc = Date.parse(`${date}T23:59:59Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utc));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return new Date(utc - (wall - utc));
}
