// The moved-in notices: the email and push that tell someone they, or a person
// of their household without an account, moved in from a date's waiting list.
// The database writes one event_spot_notices row per person moved in and
// recipient; each firing claims a church's rows, queues their emails, marks
// them attempted and pushes them. They go out whatever the recipient's
// reminder settings and phone switches are.
//
// A claim is marked attempted just before its push. One a firing never got to
// attempt is claimed again once it is stale; an attempted one never is, since
// its push may have reached Expo. A notice's email is keyed by its id, so
// queueing it again adds nothing.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js import
// so it can be unit tested offline against the structural types.

import { chunk } from "./chunk.ts";
import { greetingName, type spotNoticeEmail } from "./email-html.ts";
import { QUEUED_EMAIL_EXPIRY_MS } from "./email-queue.ts";
import { formatReminderDate } from "./event-time.ts";
import type { ExpoPusher, PushNotice } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";

const BATCH = 100;

type QueryError = { message: string } | null;

/** One row of event_spot_notices_claim(). */
export interface SpotNoticeRow {
  notice_id: string;
  event_id: string;
  occurrence_date: string;
  /** The date's own row, when it was edited on its own. */
  edited_id: string | null;
  group_id: string;
  title: string;
  starts_at: string;
  /** False when it tells the household about someone without an account. */
  about_recipient: boolean;
  moved_first_name: string | null;
  moved_preferred_name: string | null;
  recipient_id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
}

/** The Resend request body for one notice's email, as its REST API spells it. */
export type SpotNoticeEmailBuilder = (notice: SpotNoticeRow) => Record<string, unknown>;

interface QueuedEmailInsert {
  org_id: string;
  profile_id: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  expires_at: string;
}

interface NoticesUpdate extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): NoticesUpdate;
  is(column: string, value: null): NoticesUpdate;
  in(column: string, values: readonly string[]): NoticesUpdate;
  select(columns: string): PromiseLike<{ data: Array<{ id: string }> | null; error: QueryError }>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface SpotNoticesClient {
  rpc(
    fn: "event_spot_notices_claim",
    args: { _org_id: string },
  ): PromiseLike<{ data: SpotNoticeRow[] | null; error: QueryError }>;
  from(table: "event_spot_notices"): {
    update(values: { emailed_at?: string; attempted_at?: string | null; claimed_at?: null }): NoticesUpdate;
  };
  from(table: "queued_emails"): {
    upsert(
      rows: QueuedEmailInsert[],
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<{ error: QueryError }>;
  };
}

export interface SpotNoticesSummary {
  orgs: number;
  /** Notices marked attempted in this firing. */
  notices: number;
  emailsQueued: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** The first name the notice calls the person moved in by; null when none is on record. */
export function movedName(notice: SpotNoticeRow): string | null {
  return notice.moved_preferred_name?.trim() || notice.moved_first_name?.trim() || null;
}

export function spotNoticeEmailKey(noticeId: string): string {
  return `event-spot/${noticeId}`;
}

/** The page of the exact date the person moved in on. */
export function spotNoticePath(notice: SpotNoticeRow): string {
  const calendar = `/g/${notice.group_id}/calendar`;
  if (notice.edited_id) return `${calendar}/${notice.edited_id}`;
  // The event page reads the occurrence only on a repeating event.
  return `${calendar}/${notice.event_id}?occurrence=${encodeURIComponent(new Date(notice.starts_at).toISOString())}`;
}

/** What one notice's email says, for `spotNoticeEmail()`: greeted to whoever gets it, about whoever moved in. */
export function spotEmailContent(
  notice: SpotNoticeRow,
  timeZone: string,
  siteUrl: string,
): Omit<Parameters<typeof spotNoticeEmail>[0], "orgName" | "accent"> {
  return {
    name: greetingName(notice.preferred_name, notice.first_name),
    moved: notice.about_recipient ? "recipient" : { firstName: movedName(notice) },
    title: notice.title,
    dateLabel: formatReminderDate(notice.starts_at, timeZone),
    eventUrl: `${siteUrl}${spotNoticePath(notice)}`,
  };
}

/** The phone notification for one notice. Its kind is one installed apps already open the event page for. */
export function spotPushNotice(notice: SpotNoticeRow, timeZone: string): PushNotice {
  const when = formatReminderDate(notice.starts_at, timeZone);
  const name = movedName(notice) ?? "Someone in your household";
  return {
    profileId: notice.recipient_id,
    title: notice.about_recipient ? "You're off the waiting list" : `${name} is off the waiting list`,
    body: `${notice.about_recipient ? "You're" : `${name} is`} going to ${notice.title} on ${when}.`,
    data: { kind: "event_reminder", groupId: notice.group_id, eventId: notice.edited_id ?? notice.event_id },
  };
}

async function queueEmails(
  supabase: SpotNoticesClient,
  orgId: string,
  notices: SpotNoticeRow[],
  build: SpotNoticeEmailBuilder,
  now: Date,
): Promise<number> {
  const latest = now.getTime() + QUEUED_EMAIL_EXPIRY_MS;
  const rows = notices
    .filter((n) => n.email?.trim())
    .map((n) => ({
      org_id: orgId,
      profile_id: n.recipient_id,
      payload: build(n),
      idempotency_key: spotNoticeEmailKey(n.notice_id),
      // One that arrives after the date started is no use.
      expires_at: new Date(Math.min(Date.parse(n.starts_at), latest)).toISOString(),
    }))
    // The table refuses a row that has already expired.
    .filter((row) => Date.parse(row.expires_at) > Date.now());
  if (rows.length === 0) return 0;
  const { error } = await supabase
    .from("queued_emails")
    .upsert(rows.map((row) => ({ ...row, org_id: orgId })), { onConflict: "idempotency_key", ignoreDuplicates: true });
  if (error) logError("queued_emails insert failed", error, { ids: { org: orgId } });
  if (error) throw new Error(`queued_emails insert failed: ${error.message}`);
  return rows.length;
}

export async function runEventSpotNotices(
  supabase: SpotNoticesClient,
  orgs: Org[],
  deps: {
    now: Date;
    pusher: ExpoPusher;
    remainingMs?: () => number;
    email: (org: Org) => SpotNoticeEmailBuilder;
  },
): Promise<SpotNoticesSummary> {
  let emailsQueued = 0;
  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const { data, error } = await supabase.rpc("event_spot_notices_claim", { _org_id: org.id });
    if (error) logError("event_spot_notices claim failed", error, { ids: { org: org.id } });
    if (error) throw new Error(`event_spot_notices claim failed: ${error.message}`);

    let sent = 0;
    const itemFailures: ItemFailure[] = [];
    const build = deps.email(org);
    for (const notices of chunk(data ?? [], BATCH)) {
      // What is left keeps an unattempted claim for a later firing.
      if (deps.remainingMs && deps.remainingMs() <= 0) break;
      const ids = notices.map((n) => n.notice_id);
      const now = deps.now.toISOString();
      let held = ids;
      try {
        emailsQueued += await queueEmails(supabase, org.id, notices, build, deps.now);
        const { data: attempted, error: attemptError } = await supabase
          .from("event_spot_notices")
          .update({ emailed_at: now, attempted_at: now })
          .eq("org_id", org.id)
          .is("attempted_at", null)
          .in("id", ids)
          .select("id");
        if (attemptError) logError("event_spot_notices attempt failed", attemptError, { ids: { org: org.id } });
        if (attemptError) throw new Error(`event_spot_notices attempt failed: ${attemptError.message}`);
        held = (attempted ?? []).map((row) => row.id);
        if (held.length === 0) continue;
        const mine = new Set(held);
        // No switch: this answers something the person asked for themselves.
        const pushed = await deps.pusher.push(
          org.id,
          null,
          notices.filter((n) => mine.has(n.notice_id)).map((n) => spotPushNotice(n, org.timezone)),
        );
        if (pushed.failed > 0 && pushed.sent === 0 && pushed.unknown === 0) {
          throw new Error(`Expo accepted none of ${pushed.failed} push(es)`);
        }
        // Some phones have it, or may, so the claim stays: a retry could push
        // it to them again.
        if (pushed.failed > 0 || pushed.unknown > 0) {
          itemFailures.push({
            item: ids[0],
            error: `${pushed.failed} push(es) failed, ${pushed.unknown} unconfirmed`,
          });
        }
        sent += held.length;
      } catch (err) {
        // Nothing was pushed, so the claims are released for the next firing.
        const { error: releaseError } = await supabase
          .from("event_spot_notices")
          .update({ claimed_at: null, attempted_at: null })
          .eq("org_id", org.id)
          .in("id", held);
        if (releaseError) logError("event_spot_notices release failed", releaseError, { ids: { org: org.id } });
        itemFailures.push({ item: ids[0], error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const summary = summarize(results);
  return {
    orgs: summary.orgs,
    notices: summary.emailsSent,
    emailsQueued,
    failed: summary.failed,
    failedItems: summary.failedItems,
  };
}
