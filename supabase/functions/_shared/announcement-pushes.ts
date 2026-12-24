// The announcement push run. Each firing finds a church's announcements
// published in the last day, claims each one in announcement_push_sends
// before anything is pushed, and pushes it to the group's members with
// Announcements on. The claim is what makes a rerun, or a firing that
// overlaps the last, push nothing twice.
//
// A claim is marked attempted just before its push is sent. One a firing
// never got to attempt (it stopped, or ran out of time) is taken over by a
// later firing once it is stale; an attempted one never is, since its push
// may have reached Expo.
//
// Before a claim is marked attempted, the announcement's emails are added to
// queued_emails, one per member with Email for Announcements on, under a key
// per announcement and person. Adding them again after a failed attempt adds
// nothing, and the queued email run (email-queue.ts) sends them.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved. Deliberately free of any supabase-js
// import so it can be unit tested offline against the structural types.

import { chunk } from "./chunk.ts";
import type { ExpoPusher, PushNotice } from "./expo-push.ts";
import { QUEUED_EMAIL_EXPIRY_MS } from "./email-queue.ts";
import { logError } from "./log.ts";
import {
  forEachOrg,
  type ItemFailure,
  type Org,
  type OrgRunCounts,
  summarize,
} from "./orgs.ts";

// Older announcements are never pushed: when this job first runs, and after
// an outage, every announcement already published would otherwise go out at
// once, long after anyone needed it.
export const LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** An announcement email still unsent after this long is dropped. */
export const EMAIL_EXPIRY_MS = QUEUED_EMAIL_EXPIRY_MS;
const IN_CHUNK = 100;
// Longer than any firing runs, so a claim this old has no firing behind it.
export const STALE_CLAIM_MS = 10 * 60 * 1000;
/** PostgREST truncates a response at max_rows without an error. */
const PAGE = 1000;

type QueryError = { message: string } | null;

export interface AnnouncementRow {
  id: string;
  group_id: string;
  title: string;
  author_id: string | null;
  content: string;
  groups: { name: string } | null;
}

/** A member an announcement email goes to. */
export interface AnnouncementEmailRecipient {
  id: string;
  email: string;
  firstName: string | null;
  preferredName: string | null;
}

/** The Resend request body for one announcement email, as its REST API spells it. */
export type AnnouncementEmailBuilder = (
  announcement: AnnouncementRow,
  recipient: AnnouncementEmailRecipient,
) => Record<string, unknown>;

interface EmailProfileRow {
  id: string;
  email: string | null;
  first_name: string | null;
  preferred_name: string | null;
}

export interface QueuedEmailInsert {
  org_id: string;
  profile_id: string;
  announcement_id: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  expires_at: string;
}

interface AnnouncementsChain extends PromiseLike<{ data: AnnouncementRow[] | null; error: QueryError }> {
  eq(column: string, value: unknown): AnnouncementsChain;
  gte(column: string, value: string): AnnouncementsChain;
  lte(column: string, value: string): AnnouncementsChain;
  gt(column: string, value: string): AnnouncementsChain;
  order(column: string): AnnouncementsChain;
  limit(count: number): AnnouncementsChain;
}

interface IdChain<Row> extends PromiseLike<{ data: Row[] | null; error: QueryError }> {
  eq(column: string, value: unknown): IdChain<Row>;
  neq(column: string, value: unknown): IdChain<Row>;
  in(column: string, values: readonly string[]): IdChain<Row>;
  gt(column: string, value: string): IdChain<Row>;
  order(column: string): IdChain<Row>;
  limit(count: number): IdChain<Row>;
}

interface ReleaseChain extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): ReleaseChain;
}

interface ClaimUpdateChain {
  eq(column: string, value: unknown): ClaimUpdateChain;
  is(column: string, value: null): ClaimUpdateChain;
  lt(column: string, value: string): ClaimUpdateChain;
  in(column: string, values: readonly string[]): ClaimUpdateChain;
  select(columns: string): PromiseLike<{ data: Array<{ announcement_id: string }> | null; error: QueryError }>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface AnnouncementPushesClient {
  from(table: "announcements"): { select(columns: string): AnnouncementsChain };
  from(table: "announcement_push_sends"): {
    upsert(
      rows: Array<{ org_id: string; announcement_id: string }>,
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): { select(columns: string): PromiseLike<{ data: Array<{ announcement_id: string }> | null; error: QueryError }> };
    update(values: { claimed_at: string } | { attempted_at: string }): ClaimUpdateChain;
    delete(): ReleaseChain;
  };
  from(table: "group_members"): { select(columns: string): IdChain<{ profile_id: string }> };
  from(table: "profiles"): { select(columns: string): IdChain<{ id: string } & Partial<EmailProfileRow>> };
  from(table: "queued_emails"): {
    upsert(
      rows: QueuedEmailInsert[],
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): PromiseLike<{ error: QueryError }>;
  };
}

export interface AnnouncementPushesSummary {
  orgs: number;
  /** Announcements claimed and handed to the pusher in this firing,
   * including any none of whose members had a phone to receive it. */
  announcements: number;
  /** Announcement emails added to the queue in this firing. */
  emailsQueued: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

async function readMembers(
  supabase: AnnouncementPushesClient,
  orgId: string,
  announcement: AnnouncementRow,
): Promise<string[]> {
  const members: string[] = [];
  // Keyset, not offset: a member leaving between pages would shift the next
  // page past someone, and the kept claim means no later firing reaches them.
  let after: string | null = null;
  for (;;) {
    let query = supabase
      .from("group_members")
      .select("profile_id")
      .eq("org_id", orgId)
      .eq("group_id", announcement.group_id);
    if (after !== null) query = query.gt("profile_id", after);
    const { data, error } = await query.order("profile_id").limit(PAGE);
    if (error) logError("group_members query failed", error, { ids: { org: orgId, announcement: announcement.id } });
    if (error) throw new Error(`group_members query failed: ${error.message}`);
    const page = data ?? [];
    members.push(...page.map((m) => m.profile_id));
    if (page.length < PAGE) break;
    after = page[page.length - 1].profile_id;
  }

  // The author wrote it, and a pending person cannot open it.
  const ids = members.filter((id) => id !== announcement.author_id);
  const people: string[] = [];
  for (const part of chunk(ids, IN_CHUNK)) {
    const { data, error: profilesError } = await supabase
      .from("profiles")
      .select("id")
      .eq("org_id", orgId)
      .neq("role", "pending")
      .in("id", part);
    if (profilesError) logError("profiles query failed", profilesError, { ids: { org: orgId, announcement: announcement.id } });
    if (profilesError) throw new Error(`profiles query failed: ${profilesError.message}`);
    people.push(...(data ?? []).map((p) => p.id));
  }
  return people;
}

/** The idempotency key of one person's email for one announcement. */
export function announcementEmailKey(announcementId: string, profileId: string): string {
  return `announcement/${announcementId}/${profileId}`;
}

/** Adds the announcement's emails to the queue for those of `people` with Email for Announcements on. */
async function queueEmails(
  supabase: AnnouncementPushesClient,
  orgId: string,
  announcement: AnnouncementRow,
  people: string[],
  build: AnnouncementEmailBuilder,
  now: Date,
): Promise<number> {
  const expiresAt = new Date(now.getTime() + EMAIL_EXPIRY_MS).toISOString();
  let queued = 0;
  for (const part of chunk(people, IN_CHUNK)) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, email, first_name, preferred_name")
      .eq("org_id", orgId)
      .eq("email_group_announcements", true)
      // Only someone who can sign in can turn these emails off.
      .eq("has_login", true)
      .in("id", part);
    if (error) logError("profiles email query failed", error, { ids: { org: orgId, announcement: announcement.id } });
    if (error) throw new Error(`profiles email query failed: ${error.message}`);
    const rows: QueuedEmailInsert[] = (data ?? [])
      .filter((p) => typeof p.email === "string" && p.email.trim() !== "")
      .map((p) => ({
        org_id: orgId,
        profile_id: p.id,
        announcement_id: announcement.id,
        payload: build(announcement, {
          id: p.id,
          email: p.email!,
          firstName: p.first_name ?? null,
          preferredName: p.preferred_name ?? null,
        }),
        idempotency_key: announcementEmailKey(announcement.id, p.id),
        expires_at: expiresAt,
      }));
    if (!rows.length) continue;
    const { error: queueError } = await supabase
      .from("queued_emails")
      .upsert(rows.map((row) => ({ ...row, org_id: orgId })), { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (queueError) logError("queued_emails insert failed", queueError, { ids: { org: orgId, announcement: announcement.id } });
    if (queueError) throw new Error(`queued_emails insert failed: ${queueError.message}`);
    queued += rows.length;
  }
  return queued;
}

/** The phone notification for one announcement to one member. */
export function announcementNotice(announcement: AnnouncementRow, profileId: string): PushNotice {
  return {
    profileId,
    title: announcement.title,
    body: announcement.groups ? `New announcement in ${announcement.groups.name}` : "New announcement",
    data: { kind: "announcement", groupId: announcement.group_id, announcementId: announcement.id },
  };
}

export async function runAnnouncementPushes(
  supabase: AnnouncementPushesClient,
  orgs: Org[],
  deps: {
    now: Date;
    pusher: ExpoPusher;
    remainingMs?: () => number;
    /** Per church, the email each member gets; without it no email is queued. */
    email?: (org: Org) => AnnouncementEmailBuilder;
  },
): Promise<AnnouncementPushesSummary> {
  let emailsQueued = 0;
  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const recent: AnnouncementRow[] = [];
    // Keyset, not offset: ids are random, so one published between pages can
    // sort ahead and repeat the last row of the page before.
    let after: string | null = null;
    for (;;) {
      let query = supabase
        .from("announcements")
        .select("id, group_id, title, author_id, content, groups(name)")
        .eq("org_id", org.id)
        .eq("is_published", true)
        .lte("published_at", deps.now.toISOString())
        .gte("published_at", new Date(deps.now.getTime() - LOOKBACK_MS).toISOString());
      if (after !== null) query = query.gt("id", after);
      const { data, error } = await query.order("id").limit(PAGE);
      if (error) logError("announcements query failed", error, { ids: { org: org.id } });
      if (error) throw new Error(`announcements query failed: ${error.message}`);
      const page = data ?? [];
      recent.push(...page);
      if (page.length < PAGE) break;
      after = page[page.length - 1].id;
    }
    if (!recent.length) return { sent: 0, sendFailures: 0 };

    const { data: claimed, error: claimError } = await supabase
      .from("announcement_push_sends")
      .upsert(recent.map((a) => ({ org_id: org.id, announcement_id: a.id })), {
        onConflict: "announcement_id",
        ignoreDuplicates: true,
      })
      .select("announcement_id");
    if (claimError) logError("announcement_push_sends claim failed", claimError, { ids: { org: org.id } });
    if (claimError) throw new Error(`announcement_push_sends claim failed: ${claimError.message}`);

    const mine = new Set((claimed ?? []).map((row) => row.announcement_id));
    for (const part of chunk(recent.map((a) => a.id), IN_CHUNK)) {
      // Concurrent firings cannot both take one over: the second re-reads
      // claimed_at after the first's update and no longer finds it stale.
      const { data: takenOver, error: takeOverError } = await supabase
        .from("announcement_push_sends")
        .update({ claimed_at: deps.now.toISOString() })
        .eq("org_id", org.id)
        .is("attempted_at", null)
        .lt("claimed_at", new Date(deps.now.getTime() - STALE_CLAIM_MS).toISOString())
        .in("announcement_id", part)
        .select("announcement_id");
      if (takeOverError) logError("announcement_push_sends take-over failed", takeOverError, { ids: { org: org.id } });
      if (takeOverError) throw new Error(`announcement_push_sends take-over failed: ${takeOverError.message}`);
      for (const row of takenOver ?? []) mine.add(row.announcement_id);
    }

    let sent = 0;
    const itemFailures: ItemFailure[] = [];
    const build = deps.email?.(org);
    for (const announcement of recent.filter((a) => mine.has(a.id))) {
      // What is left keeps an unattempted claim for a later firing.
      if (deps.remainingMs && deps.remainingMs() <= 0) break;
      try {
        const people = await readMembers(supabase, org.id, announcement);
        if (build) emailsQueued += await queueEmails(supabase, org.id, announcement, people, build, deps.now);
        const { data: attempt, error: attemptError } = await supabase
          .from("announcement_push_sends")
          .update({ attempted_at: deps.now.toISOString() })
          .eq("org_id", org.id)
          .eq("announcement_id", announcement.id)
          .is("attempted_at", null)
          .select("announcement_id");
        if (attemptError) logError("announcement_push_sends attempt failed", attemptError, { ids: { org: org.id } });
        if (attemptError) throw new Error(`announcement_push_sends attempt failed: ${attemptError.message}`);
        if (!attempt?.length) continue;
        const pushed = await deps.pusher.push(
          org.id,
          "announcements",
          people.map((profileId) => announcementNotice(announcement, profileId)),
        );
        if (pushed.failed > 0 && pushed.sent === 0 && pushed.unknown === 0) {
          throw new Error(`Expo accepted none of ${pushed.failed} push(es)`);
        }
        // Some phones have it, or may, so the claim stays: a retry could push
        // it to them again.
        if (pushed.failed > 0 || pushed.unknown > 0) {
          itemFailures.push({
            item: announcement.id,
            error: `${pushed.failed} push(es) failed, ${pushed.unknown} unconfirmed`,
          });
        }
        sent++;
      } catch (err) {
        // Nothing was pushed, so the claim is released for the next firing.
        // A claim left by a release that fails before the attempt is still
        // taken over once it is stale.
        const { error: releaseError } = await supabase
          .from("announcement_push_sends")
          .delete()
          .eq("org_id", org.id)
          .eq("announcement_id", announcement.id);
        if (releaseError) logError("announcement_push_sends release failed", releaseError, { ids: { org: org.id } });
        itemFailures.push({
          item: announcement.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const summary = summarize(results);
  return {
    orgs: summary.orgs,
    announcements: summary.emailsSent,
    emailsQueued,
    failed: summary.failed,
    failedItems: summary.failedItems,
  };
}
