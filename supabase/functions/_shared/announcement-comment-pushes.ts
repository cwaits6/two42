// The announcement comment push run. Each firing finds a church's comments
// of the last day, claims each one in announcement_comment_push_sends before
// anything is pushed, and pushes it to the person who wrote the announcement,
// if they still belong to its group and have Announcements on. Claims work
// as they do in announcement-pushes.ts: marked attempted just before the
// push, taken over by a later firing only while stale and unattempted.
//
// The notice carries the announcement's title and never the comment's text.
//
// Runs on the service key, so every chain here carries the org_id the
// listActiveOrgs() read resolved, which is the comment row's own. The
// announcement is reached only as an embed of that org-filtered comment.
// Deliberately free of any supabase-js import so it can be unit tested
// offline against the structural types.

import { chunk } from "./chunk.ts";
import type { ExpoPusher, PushNotice } from "./expo-push.ts";
import { logError } from "./log.ts";
import { forEachOrg, type ItemFailure, type Org, type OrgRunCounts, summarize } from "./orgs.ts";

// Older comments are never pushed, so the job's first run and the run after
// an outage do not push a backlog.
export const COMMENT_LOOKBACK_MS = 24 * 60 * 60 * 1000;
// Longer than any firing runs, so a claim this old has no firing behind it.
export const COMMENT_STALE_CLAIM_MS = 10 * 60 * 1000;
const IN_CHUNK = 100;
/** PostgREST truncates a response at max_rows without an error. */
const PAGE = 1000;

type QueryError = { message: string } | null;

export interface CommentRow {
  id: string;
  announcement_id: string;
  author_id: string;
  announcements: { group_id: string; title: string; author_id: string | null } | null;
}

interface CommentsChain extends PromiseLike<{ data: CommentRow[] | null; error: QueryError }> {
  eq(column: string, value: unknown): CommentsChain;
  gte(column: string, value: string): CommentsChain;
  gt(column: string, value: string): CommentsChain;
  order(column: string): CommentsChain;
  limit(count: number): CommentsChain;
}

interface IdChain<Row> extends PromiseLike<{ data: Row[] | null; error: QueryError }> {
  eq(column: string, value: unknown): IdChain<Row>;
  neq(column: string, value: unknown): IdChain<Row>;
}

interface ReleaseChain extends PromiseLike<{ error: QueryError }> {
  eq(column: string, value: unknown): ReleaseChain;
}

interface ClaimUpdateChain {
  eq(column: string, value: unknown): ClaimUpdateChain;
  is(column: string, value: null): ClaimUpdateChain;
  lt(column: string, value: string): ClaimUpdateChain;
  in(column: string, values: readonly string[]): ClaimUpdateChain;
  select(columns: string): PromiseLike<{ data: Array<{ comment_id: string }> | null; error: QueryError }>;
}

/** The narrow slice of the Supabase client this module needs. */
export interface AnnouncementCommentPushesClient {
  from(table: "announcement_comments"): { select(columns: string): CommentsChain };
  from(table: "announcement_comment_push_sends"): {
    upsert(
      rows: Array<{ org_id: string; comment_id: string }>,
      options: { onConflict: string; ignoreDuplicates: boolean },
    ): { select(columns: string): PromiseLike<{ data: Array<{ comment_id: string }> | null; error: QueryError }> };
    update(values: { claimed_at: string } | { attempted_at: string }): ClaimUpdateChain;
    delete(): ReleaseChain;
  };
  from(table: "group_members"): { select(columns: string): IdChain<{ profile_id: string }> };
  from(table: "profiles"): { select(columns: string): IdChain<{ id: string }> };
}

export interface AnnouncementCommentPushesSummary {
  orgs: number;
  /** Comments claimed and handed to the pusher in this firing, including
   * any whose announcement's author had no phone to receive it. */
  comments: number;
  failed: Array<{ org: string; error: string }>;
  failedItems: Array<{ org: string; item: string; error: string }>;
}

/** The phone notification to an announcement's author for one comment on it. */
export function commentNotice(comment: CommentRow, profileId: string): PushNotice {
  return {
    profileId,
    title: comment.announcements?.title ?? "Announcement",
    body: "New comment on your announcement",
    data: { kind: "announcement", groupId: comment.announcements?.group_id ?? "", announcementId: comment.announcement_id },
  };
}

/** The author, if they can still open the announcement: in its group and not pending. */
async function readRecipient(
  supabase: AnnouncementCommentPushesClient,
  orgId: string,
  comment: CommentRow,
  authorId: string,
  groupId: string,
): Promise<string | null> {
  const { data: member, error: memberError } = await supabase
    .from("group_members")
    .select("profile_id")
    .eq("org_id", orgId)
    .eq("group_id", groupId)
    .eq("profile_id", authorId);
  if (memberError) logError("group_members query failed", memberError, { ids: { org: orgId, comment: comment.id } });
  if (memberError) throw new Error(`group_members query failed: ${memberError.message}`);
  if (!member?.length) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id")
    .eq("org_id", orgId)
    .neq("role", "pending")
    .eq("id", authorId);
  if (profileError) logError("profiles query failed", profileError, { ids: { org: orgId, comment: comment.id } });
  if (profileError) throw new Error(`profiles query failed: ${profileError.message}`);
  return profile?.length ? authorId : null;
}

export async function runAnnouncementCommentPushes(
  supabase: AnnouncementCommentPushesClient,
  orgs: Org[],
  deps: { now: Date; pusher: ExpoPusher; remainingMs?: () => number },
): Promise<AnnouncementCommentPushesSummary> {
  const results = await forEachOrg(orgs, async (org): Promise<OrgRunCounts> => {
    const recent: CommentRow[] = [];
    // Keyset, not offset: ids are random, so one written between pages can
    // sort ahead and repeat the last row of the page before.
    let after: string | null = null;
    for (;;) {
      let query = supabase
        .from("announcement_comments")
        .select("id, announcement_id, author_id, announcements(group_id, title, author_id)")
        .eq("org_id", org.id)
        .gte("created_at", new Date(deps.now.getTime() - COMMENT_LOOKBACK_MS).toISOString());
      if (after !== null) query = query.gt("id", after);
      const { data, error } = await query.order("id").limit(PAGE);
      if (error) logError("announcement_comments query failed", error, { ids: { org: org.id } });
      if (error) throw new Error(`announcement_comments query failed: ${error.message}`);
      const page = data ?? [];
      recent.push(...page);
      if (page.length < PAGE) break;
      after = page[page.length - 1].id;
    }
    // Nobody is told about their own comment, and an announcement whose
    // author's account is gone has nobody to tell.
    const due = recent.filter((c) => c.announcements?.author_id && c.announcements.author_id !== c.author_id);
    if (!due.length) return { sent: 0, sendFailures: 0 };

    const { data: claimed, error: claimError } = await supabase
      .from("announcement_comment_push_sends")
      .upsert(due.map((c) => ({ org_id: org.id, comment_id: c.id })), {
        onConflict: "comment_id",
        ignoreDuplicates: true,
      })
      .select("comment_id");
    if (claimError) logError("announcement_comment_push_sends claim failed", claimError, { ids: { org: org.id } });
    if (claimError) throw new Error(`announcement_comment_push_sends claim failed: ${claimError.message}`);

    const mine = new Set((claimed ?? []).map((row) => row.comment_id));
    for (const part of chunk(due.map((c) => c.id), IN_CHUNK)) {
      // Concurrent firings cannot both take one over: the second re-reads
      // claimed_at after the first's update and no longer finds it stale.
      const { data: takenOver, error: takeOverError } = await supabase
        .from("announcement_comment_push_sends")
        .update({ claimed_at: deps.now.toISOString() })
        .eq("org_id", org.id)
        .is("attempted_at", null)
        .lt("claimed_at", new Date(deps.now.getTime() - COMMENT_STALE_CLAIM_MS).toISOString())
        .in("comment_id", part)
        .select("comment_id");
      if (takeOverError) logError("announcement_comment_push_sends take-over failed", takeOverError, { ids: { org: org.id } });
      if (takeOverError) throw new Error(`announcement_comment_push_sends take-over failed: ${takeOverError.message}`);
      for (const row of takenOver ?? []) mine.add(row.comment_id);
    }

    let sent = 0;
    const itemFailures: ItemFailure[] = [];
    for (const comment of due.filter((c) => mine.has(c.id))) {
      // What is left keeps an unattempted claim for a later firing.
      if (deps.remainingMs && deps.remainingMs() <= 0) break;
      try {
        const announcement = comment.announcements!;
        const recipient = await readRecipient(supabase, org.id, comment, announcement.author_id!, announcement.group_id);
        const { data: attempt, error: attemptError } = await supabase
          .from("announcement_comment_push_sends")
          .update({ attempted_at: deps.now.toISOString() })
          .eq("org_id", org.id)
          .eq("comment_id", comment.id)
          .is("attempted_at", null)
          .select("comment_id");
        if (attemptError) logError("announcement_comment_push_sends attempt failed", attemptError, { ids: { org: org.id } });
        if (attemptError) throw new Error(`announcement_comment_push_sends attempt failed: ${attemptError.message}`);
        if (!attempt?.length) continue;
        // The claim stays for an author who can no longer open the
        // announcement, so the comment is not looked at again.
        if (recipient === null) continue;
        const pushed = await deps.pusher.push(org.id, "announcements", [commentNotice(comment, recipient)]);
        if (pushed.failed > 0 && pushed.sent === 0 && pushed.unknown === 0) {
          throw new Error(`Expo accepted none of ${pushed.failed} push(es)`);
        }
        // Some phones have it, or may, so the claim stays: a retry could push
        // it to them again.
        if (pushed.failed > 0 || pushed.unknown > 0) {
          itemFailures.push({ item: comment.id, error: `${pushed.failed} push(es) failed, ${pushed.unknown} unconfirmed` });
        }
        sent++;
      } catch (err) {
        // Nothing was pushed, so the claim is released for the next firing.
        const { error: releaseError } = await supabase
          .from("announcement_comment_push_sends")
          .delete()
          .eq("org_id", org.id)
          .eq("comment_id", comment.id);
        if (releaseError) logError("announcement_comment_push_sends release failed", releaseError, { ids: { org: org.id } });
        itemFailures.push({ item: comment.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { sent, sendFailures: 0, itemFailures };
  });

  const summary = summarize(results);
  return {
    orgs: summary.orgs,
    comments: summary.emailsSent,
    failed: summary.failed,
    failedItems: summary.failedItems,
  };
}
