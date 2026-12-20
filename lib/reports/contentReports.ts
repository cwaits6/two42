// Reports on prayer requests, prayer comments, announcement comments and
// profiles, as the church admin's Reports page lists them. Prayer copies are
// the sealed text, opened here on the server.
import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/log";
import type { NameParts } from "@/lib/names";
import { decryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import type { ReportKind } from "@/lib/reports/copy";
import type { Database } from "@/lib/supabase/database.types";
import { fetchAll, PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { readList } from "@/lib/supabase/readList";

const NAME_COLUMNS = "first_name, last_name, preferred_name, suffix";

const COPY_COLUMNS =
  "id, org_id, kind, target_id, parent_title, copy_body, copy_ciphertext, copy_avatar_url, copy_is_anonymous";

export const OPEN_CONTENT_REPORT_SELECT =
  `${COPY_COLUMNS}, note, created_at, reporter:profiles!content_reports_reporter_fkey(${NAME_COLUMNS}), author:profiles!content_reports_author_fkey(${NAME_COLUMNS}), has_reported_photo, group:groups!content_reports_group_fkey(name)` as const;

export const DELETED_CONTENT_REPORT_SELECT =
  `${COPY_COLUMNS}, resolved_at, author:profiles!content_reports_author_fkey(${NAME_COLUMNS}), resolver:profiles!content_reports_resolved_by_fkey(${NAME_COLUMNS}), group:groups!content_reports_group_fkey(name)` as const;

interface CopyRow {
  id: string;
  org_id: string;
  kind: ReportKind;
  target_id: string;
  parent_title: string | null;
  copy_body: string | null;
  copy_ciphertext: string | null;
  copy_avatar_url: string | null;
  copy_is_anonymous: boolean;
  author: NameParts | null;
  group: { name: string } | null;
}

type OpenRow = CopyRow & {
  note: string | null;
  created_at: string;
  reporter: NameParts | null;
  /** has_reported_photo(): the same URL and, for the profile's own object, the same upload. */
  has_reported_photo: boolean | null;
};

type DeletedRow = CopyRow & { resolved_at: string; resolver: NameParts | null };

interface ReportedCopy {
  id: string;
  kind: ReportKind;
  /** The writer, or the profile reported; null when unnamed or their account is deleted. */
  author: NameParts | null;
  /** An anonymous request or a hidden-name comment: the writer is never shown. */
  anonymous: boolean;
  group_name: string | null;
  /** The announcement a comment is on. */
  parent_title: string | null;
  /** What was reported, as it read then; null when it couldn't be opened. */
  text: string | null;
}

export interface OpenContentReport extends ReportedCopy {
  note: string | null;
  created_at: string;
  reporter: NameParts | null;
  /** The profile's photo when it was reported, as stored. */
  photo_url: string | null;
  /** The profile still has the reported photo, so there is one to delete; a newer photo wasn't reported. */
  has_photo: boolean;
}

export interface DeletedContentReport extends ReportedCopy {
  resolved_at: string;
  /** The church admin who deleted it, or null once their account is deleted. */
  resolver: NameParts | null;
}

function openCopy(row: CopyRow, keys: PrayerKeys | null): ReportedCopy {
  let text = row.copy_body;
  if (row.copy_ciphertext) {
    text = null;
    if (keys) {
      try {
        text = decryptBody(keys, row.org_id, row.target_id, row.copy_ciphertext);
      } catch (err) {
        logError("Reported prayer text could not be opened", err, { ids: { report: row.id } });
      }
    }
  }
  return {
    id: row.id,
    kind: row.kind,
    author: row.copy_is_anonymous ? null : row.author,
    anonymous: row.copy_is_anonymous,
    group_name: row.group?.name ?? null,
    parent_title: row.parent_title,
    text,
  };
}

/**
 * The church's open content reports, newest first, or null when they couldn't
 * be read. `orgId` must come from an anchor the caller already validated.
 * `keys` opens prayer copies; without them those copies read as unavailable.
 */
export async function listOpenContentReports(
  supabase: SupabaseClient<Database>,
  orgId: string,
  keys: PrayerKeys | null,
): Promise<OpenContentReport[] | null> {
  const read = await fetchAll((from, to) =>
    supabase
      .from("content_reports")
      .select(OPEN_CONTENT_REPORT_SELECT)
      .eq("org_id", orgId)
      .is("resolved_at", null)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to),
  );
  const rows = readList(read as unknown as { data: OpenRow[] | null; error: typeof read.error }, "open content reports");
  return (
    rows?.map((row) => ({
      ...openCopy(row, keys),
      note: row.note,
      created_at: row.created_at,
      reporter: row.reporter,
      photo_url: row.kind === "profile" ? row.copy_avatar_url : null,
      has_photo: row.kind === "profile" && row.has_reported_photo === true,
    })) ?? null
  );
}

/** How long deleted content stays listed on the Reports page, as removed messages do. */
export const DELETED_CONTENT_DAYS = 30;
const DELETED_CONTENT_LIMIT = 200;

/**
 * What a church admin deleted from a report in the last 30 days, newest
 * first, each reported row once, or null when they couldn't be read.
 */
export async function listDeletedContentReports(
  supabase: SupabaseClient<Database>,
  orgId: string,
  keys: PrayerKeys | null,
  now: Date = new Date(),
): Promise<DeletedContentReport[] | null> {
  const since = new Date(now.getTime() - DELETED_CONTENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const seen = new Set<string>();
  const deleted: DeletedContentReport[] = [];
  // Several reports can share one target, so pages are read until enough
  // distinct targets are in; only an empty page ends it, as fetchAll() does.
  for (let from = 0; deleted.length < DELETED_CONTENT_LIMIT; ) {
    const read = await supabase
      .from("content_reports")
      .select(DELETED_CONTENT_REPORT_SELECT)
      .eq("org_id", orgId)
      .eq("resolution", "deleted")
      .gte("resolved_at", since)
      .order("resolved_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    const rows = readList(read as unknown as { data: DeletedRow[] | null; error: typeof read.error }, "deleted content reports");
    if (!rows) return null;
    if (rows.length === 0) break;
    from += rows.length;
    for (const row of rows) {
      const target = `${row.kind}:${row.target_id}`;
      if (seen.has(target)) continue;
      seen.add(target);
      deleted.push({ ...openCopy(row, keys), resolved_at: row.resolved_at, resolver: row.resolver });
      if (deleted.length === DELETED_CONTENT_LIMIT) break;
    }
  }
  return deleted;
}
