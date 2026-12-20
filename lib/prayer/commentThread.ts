// Comments are opened only here, on the server, because the text is sealed.
// The database decides which comments a person reads, the request's audience
// included, so the page reads them with the request client. Two of a private
// comment's readers, a hidden-name writer and the author of an anonymous
// request, are known only by a keyed hash the database cannot compute: those
// comments alone are read on the service key, only on requests the request
// client already returned, and this decides who sees each one.
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/supabase/database.types";
import { fetchAll, PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { authorHash, decryptBody, isAuthor, type PrayerKeys } from "./crypto";
import type { PrayerCommentView } from "./comments";

type CommentRow = Tables<"prayer_comments">;

export type SealedCommentRow = Pick<
  CommentRow,
  "id" | "request_id" | "body_ciphertext" | "only_asker" | "hide_name" | "writer_id" | "writer_hash" | "created_at"
>;

const SEALED_COMMENT_COLUMNS = "id, request_id, body_ciphertext, only_asker, hide_name, writer_id, writer_hash, created_at";

/**
 * Every comment on the group's requests the client may read, oldest first.
 * Pass the request client, so the database's read rules decide. `orgId` must
 * come from an anchor the caller already validated.
 */
export function readCommentRows(client: SupabaseClient<Database>, orgId: string, groupId: string) {
  return fetchAll<SealedCommentRow, PostgrestError>((from, to) =>
    client
      .from("prayer_comments")
      .select(`${SEALED_COMMENT_COLUMNS}, prayer_requests!inner(group_id)`)
      .eq("org_id", orgId)
      .eq("prayer_requests.group_id", groupId)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
}

/**
 * Request ids per service read. Every id goes into the URL, twice for an
 * anonymous request, and PostgREST refuses a URL past about 8 KB.
 */
export const HASH_ONLY_CHUNK = 50;

/**
 * The private comments the database can't judge for this viewer: those under a
 * hidden name, and every private comment on an anonymous request, whose asker
 * only the author key recognises. Only on `requestIds`, which must be the
 * requests the request client returned in the same render, so no comment on a
 * request the viewer can't read is ever read. `orgId` must come from an anchor
 * the caller already validated.
 */
export async function readHashOnlyPrivateComments(
  client: SupabaseClient<Database>,
  orgId: string,
  requests: { requestIds: readonly string[]; anonymousRequestIds: readonly string[] },
): Promise<{ data: SealedCommentRow[] | null; error: PostgrestError | null }> {
  const anonymous = new Set(requests.anonymousRequestIds);
  const chunks: string[][] = [];
  for (let i = 0; i < requests.requestIds.length; i += HASH_ONLY_CHUNK) {
    chunks.push(requests.requestIds.slice(i, i + HASH_ONLY_CHUNK));
  }
  const reads = await Promise.all(
    chunks.map((ids) => {
      const anonymousIds = ids.filter((id) => anonymous.has(id));
      return fetchAll<SealedCommentRow, PostgrestError>((from, to) => {
        const query = client
          .from("prayer_comments")
          .select(SEALED_COMMENT_COLUMNS)
          .eq("org_id", orgId)
          .eq("only_asker", true)
          .in("request_id", ids);
        const hashOnly =
          anonymousIds.length > 0
            ? query.or(`writer_id.is.null,request_id.in.(${anonymousIds.join(",")})`)
            : query.is("writer_id", null);
        return hashOnly.order("created_at").order("id").range(from, to);
      });
    }),
  );
  const rows: SealedCommentRow[][] = [];
  for (const read of reads) {
    if (read.error) return { data: null, error: read.error };
    rows.push(read.data ?? []);
  }
  return { data: mergeCommentRows(...rows), error: null };
}

/**
 * Leaves out the comments a named writer the viewer blocked wrote, as the read
 * policy does on the request client, except on requests the viewer looks
 * after. For the service-key read, which no read policy filters.
 */
export function dropBlockedWriters<Row extends Pick<SealedCommentRow, "request_id" | "hide_name" | "writer_id">>(
  rows: readonly Row[],
  opts: {
    blocked: ReadonlySet<string>;
    requests: ReadonlyMap<string, { can_moderate: boolean }>;
    /** A church admin looks after every request they can read. */
    churchAdmin: boolean;
  },
): Row[] {
  if (opts.blocked.size === 0 || opts.churchAdmin) return [...rows];
  return rows.filter(
    (row) =>
      row.hide_name ||
      !row.writer_id ||
      !opts.blocked.has(row.writer_id) ||
      opts.requests.get(row.request_id)?.can_moderate === true,
  );
}

/** Both reads together, by id, oldest first. */
export function mergeCommentRows(...reads: readonly (readonly SealedCommentRow[])[]): SealedCommentRow[] {
  const byId = new Map<string, SealedCommentRow>();
  for (const row of reads.flat()) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) =>
    a.created_at === b.created_at ? a.id.localeCompare(b.id) : a.created_at.localeCompare(b.created_at),
  );
}

/**
 * Every writer hash isAuthor() accepts for this person on this row: one under
 * the current author key and, while a rotation keeps it configured, one under
 * the previous key.
 */
export function authorHashes(keys: PrayerKeys, orgId: string, rowId: string, personId: string): string[] {
  const rings = keys.author.previous
    ? [keys, { ...keys, author: { current: keys.author.previous, previous: null } }]
    : [keys];
  return rings.map((ring) => authorHash(ring, orgId, rowId, personId));
}

/** Whether the viewer wrote the row: by id when named, else by the keyed hash over the row id. */
export function wroteComment(
  keys: PrayerKeys,
  orgId: string,
  viewerId: string,
  row: Pick<SealedCommentRow, "id" | "writer_id" | "writer_hash">,
): boolean {
  if (row.writer_id) return row.writer_id === viewerId;
  return row.writer_hash !== null && isAuthor(keys, orgId, row.id, viewerId, row.writer_hash);
}

export interface OpenedComment {
  view: Omit<PrayerCommentView, "first_name" | "last_name" | "preferred_name" | "suffix">;
  /** For the name lookup only; never sent to the browser. Null on a hidden-name comment. */
  writerId: string | null;
}

/**
 * The comments the viewer may read, opened. A private comment reaches only its
 * writer and the person who posted the request (`mine` on the opened wall row,
 * which recognises an anonymous author by hash); one the viewer may not read is
 * dropped before its text is opened. Comments on a request not in `requests`
 * are dropped too. A comment can be deleted by its writer, the request's poster
 * and whoever the database says moderates the request. Throws when any text the
 * viewer may read fails to open.
 */
export function openComments(
  rows: readonly SealedCommentRow[],
  opts: {
    viewerId: string;
    orgId: string;
    keys: PrayerKeys;
    requests: ReadonlyMap<string, { mine: boolean; can_moderate: boolean }>;
  },
): OpenedComment[] {
  return rows.flatMap((row) => {
    const request = opts.requests.get(row.request_id);
    if (!request) return [];
    const wrote = wroteComment(opts.keys, opts.orgId, opts.viewerId, row);
    if (row.only_asker && !wrote && !request.mine) return [];
    return [
      {
        view: {
          id: row.id,
          request_id: row.request_id,
          body: decryptBody(opts.keys, opts.orgId, row.id, row.body_ciphertext),
          only_asker: row.only_asker,
          hide_name: row.hide_name,
          created_at: row.created_at,
          mine: wrote,
          can_delete: wrote || request.mine || request.can_moderate,
        },
        writerId: row.hide_name ? null : row.writer_id,
      },
    ];
  });
}

export type CommentWriterName = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };

/** Names of the named writers the client can see; pass the request client so the profiles read policy decides. */
export async function commentWriterNames(client: SupabaseClient, orgId: string, ids: readonly string[]) {
  if (ids.length === 0) return { data: [] as CommentWriterName[], error: null };
  const { data, error } = await client
    .from("profiles")
    .select("id, first_name, last_name, preferred_name, suffix")
    .eq("org_id", orgId)
    .in("id", [...new Set(ids)])
    .returns<CommentWriterName[]>();
  return error ? { data: null, error } : { data: data ?? [], error: null };
}

export type HashedCommentRow = SealedCommentRow & { prayer_requests: { group_id: string; groups: { name: string } | null } | null };

/**
 * The person's hidden-name comments, which no foreign key ties to them: every
 * hidden-name comment in the church is read, since only the author key tells
 * whose is whose. `orgId` must come from an anchor the caller already validated.
 */
export async function hashedCommentsOf(client: SupabaseClient, orgId: string, personId: string, keys: PrayerKeys) {
  // Keyset, not offset: a comment deleted mid-scan must not shift an unread row past the cursor.
  const rows: HashedCommentRow[] = [];
  let after: string | null = null;
  for (;;) {
    let query = client
      .from("prayer_comments")
      .select(
        "id, request_id, body_ciphertext, only_asker, hide_name, writer_id, writer_hash, created_at, prayer_requests(group_id, groups(name))",
      )
      .eq("org_id", orgId)
      .is("writer_id", null);
    if (after) query = query.gt("id", after);
    const { data, error } = await query.order("id").limit(PAGE_SIZE).returns<HashedCommentRow[]>();
    if (error) return { data: null, error };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    after = batch[batch.length - 1].id;
  }
  return { data: rows.filter((row) => wroteComment(keys, orgId, personId, row)), error: null };
}
