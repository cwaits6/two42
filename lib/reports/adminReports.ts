import type { SupabaseClient } from "@supabase/supabase-js";
import { reportPhotoUrls } from "@/lib/messages/reportPhotos";
import { listOpenReports, listRemovedReports, type OpenReport, type RemovedReport } from "@/lib/messages/reports";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import {
  listDeletedContentReports,
  listOpenContentReports,
  type DeletedContentReport,
  type OpenContentReport,
} from "@/lib/reports/contentReports";
import { mintSignedUrls } from "@/lib/storage/read";
import type { Database } from "@/lib/supabase/database.types";

/** What the Reports page shows, on the web and in the phone app. */
export interface AdminReports {
  /** Open reports on messages, newest first. */
  reports: OpenReport[];
  /** Messages removed lately, newest first. */
  removed: RemovedReport[];
  /** Open reports on prayer requests, comments and profiles, newest first. */
  content: OpenContentReport[];
  /** What was deleted from a content report lately, newest first. */
  deletedContent: DeletedContentReport[];
  /** Signed links to each open message report's photos, by report id. */
  photos: Record<string, string[]>;
  /** A signed link to each open profile report's photo, by report id. */
  contentPhotos: Record<string, string>;
}

/**
 * The church's reports, or null when any of the lists couldn't be read.
 * `supabase` is the church admin's own client and `orgId` comes from an
 * anchor the caller already validated.
 */
export async function loadAdminReports(supabase: SupabaseClient<Database>, orgId: string): Promise<AdminReports | null> {
  const keys = loadPrayerKeys();
  const [reports, removed, content, deletedContent] = await Promise.all([
    listOpenReports(supabase, orgId),
    listRemovedReports(supabase, orgId),
    listOpenContentReports(supabase, orgId, keys),
    listDeletedContentReports(supabase, orgId, keys),
  ]);
  if (!reports || !removed || !content || !deletedContent) return null;
  const [photos, contentPhotos] = await Promise.all([reportPhotoUrls(orgId, reports), profilePhotoUrls(content)]);
  return { reports, removed, content, deletedContent, photos, contentPhotos };
}

/**
 * A signed link to each reported profile's photo, by report id, while the
 * profile still has that photo: a new upload can reuse its link, so a photo
 * changed or deleted since has none.
 */
async function profilePhotoUrls(content: OpenContentReport[]): Promise<Record<string, string>> {
  const withPhoto = content.filter((report) => report.photo_url && report.has_photo);
  const urls = await mintSignedUrls(withPhoto.map((report) => report.photo_url));
  const byReport: Record<string, string> = {};
  withPhoto.forEach((report, index) => {
    const url = urls[index];
    if (url) byReport[report.id] = url;
  });
  return byReport;
}
