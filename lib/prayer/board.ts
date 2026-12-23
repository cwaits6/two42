import { logError } from "@/lib/log";
import type { PrayerCommentView } from "@/lib/prayer/comments";
import { readBlockedIds } from "@/lib/moderation/blockedPeople";
import {
  commentWriterNames,
  dropBlockedWriters,
  mergeCommentRows,
  openComments,
  readCommentRows,
  readHashOnlyPrivateComments,
} from "@/lib/prayer/commentThread";
import type { PrayerKeys } from "@/lib/prayer/crypto";
import { hiddenById, NO_HIDDEN_PEOPLE, type HiddenById } from "@/lib/people/hiddenPeople";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { openWallRows } from "@/lib/prayer/wall";
import { readList } from "@/lib/supabase/readList";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { PrayerWallRow } from "@/lib/types";

export type PrayerThreads = Record<string, PrayerCommentView[]>;

/**
 * The group's wall as the viewer may read it, opened. "failed" when the wall
 * can't be read or any text can't be opened: callers show a failed state, never
 * ciphertext or a partial wall. `comments` is null when they couldn't be read:
 * the wall still shows, with no comments and no way to add one. A hidden
 * person's name comes in hidden_author and hidden_writer, for the caller to
 * fold in or to pass on.
 */
export type PrayerBoardRead =
  | "failed"
  | { requests: PrayerWallRow[]; comments: PrayerThreads | null };

/**
 * `orgId` must come from the viewer's own RLS-scoped profile and `groupId`
 * must be a group the viewer belongs to. The private comments read on the
 * service key is filtered on `orgId` and on the request ids of the viewer's
 * own group-scoped wall read, never on `groupId` itself.
 */
export async function readPrayerBoard(opts: {
  orgId: string;
  groupId: string;
  viewerId: string;
  keys: PrayerKeys;
}): Promise<PrayerBoardRead> {
  const supabase = await createClient();
  const [raws, hiddenPeople] = await Promise.all([
    supabase
      .from("prayer_wall")
      .select("*")
      .eq("org_id", opts.orgId)
      .eq("group_id", opts.groupId)
      .order("created_at", { ascending: false })
      .then((read) => readList(read, "prayer requests")),
    readHiddenPeople(),
  ]);
  if (!raws) return "failed";

  let requests: PrayerWallRow[];
  try {
    requests = openWallRows(raws, { ...opts, hidden: hiddenPeople ? hiddenById(hiddenPeople) : NO_HIDDEN_PEOPLE });
  } catch (err) {
    logError("Prayer requests could not be opened", err, { route: "/g/[groupId]/prayer" });
    return "failed";
  }

  const comments = await readThreads({ ...opts, wall: requests, hidden: hiddenPeople && hiddenById(hiddenPeople) });
  if (comments === "failed") return "failed";
  return { requests, comments: comments === "unavailable" ? null : comments };
}

/**
 * The comments the viewer may read, by request. The request client reads every
 * comment the database can judge; the service key reads only the private
 * comments it can't, and only on the requests the request client returned for
 * this wall. "failed" when a comment's text cannot be opened, which fails the
 * wall as request text does.
 */
async function readThreads(opts: {
  orgId: string;
  groupId: string;
  viewerId: string;
  keys: PrayerKeys;
  wall: PrayerWallRow[];
  hidden: HiddenById | null;
}): Promise<PrayerThreads | "unavailable" | "failed"> {
  const supabase = await createClient();
  const [readable, hashOnly, blocked] = await Promise.all([
    readCommentRows(supabase, opts.orgId, opts.groupId),
    readHashOnlyPrivateComments(await createServiceClient(), opts.orgId, {
      requestIds: opts.wall.map((r) => r.id),
      anonymousRequestIds: opts.wall.filter((r) => r.is_anonymous).map((r) => r.id),
    }),
    readBlockedIds(supabase, opts.orgId, opts.viewerId),
  ]);
  const failure = readable.error ?? hashOnly.error ?? blocked.error;
  if (failure || !readable.data || !hashOnly.data || !blocked.data) {
    logError("Failed to read prayer comments", failure, { route: "/g/[groupId]/prayer" });
    return "unavailable";
  }
  const requests = new Map(opts.wall.map((r) => [r.id, r]));
  const hashOnlyShown = dropBlockedWriters(hashOnly.data, { blocked: blocked.data, requests });
  let opened;
  try {
    opened = openComments(mergeCommentRows(readable.data, hashOnlyShown), {
      ...opts,
      requests,
    });
  } catch (err) {
    logError("Prayer comments could not be opened", err, { route: "/g/[groupId]/prayer" });
    return "failed";
  }
  const names = await commentWriterNames(
    supabase,
    opts.orgId,
    opened.flatMap((c) => (c.writerId ? [c.writerId] : [])),
  );
  if (names.error || !names.data) {
    logError("Failed to read prayer comment writers", names.error, { route: "/g/[groupId]/prayer" });
    return "unavailable";
  }
  if (!opts.hidden) return "unavailable";
  const byId = new Map(names.data.map((n) => [n.id, n]));
  const threads: PrayerThreads = {};
  for (const { view, writerId } of opened) {
    const name = writerId ? byId.get(writerId) : undefined;
    const hidden = writerId && !name ? opts.hidden.get(writerId) : undefined;
    (threads[view.request_id] ??= []).push({
      ...view,
      first_name: name?.first_name ?? null,
      last_name: name?.last_name ?? null,
      preferred_name: name?.preferred_name ?? null,
      suffix: name?.suffix ?? null,
      ...(hidden && {
        hidden_writer: {
          first_name: hidden.first_name,
          last_name: hidden.last_name,
          preferred_name: hidden.preferred_name,
          suffix: hidden.suffix,
        },
      }),
    });
  }
  return threads;
}
