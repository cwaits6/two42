// Signed links to the photos sent with reports. This module owns its client
// and never accepts a SupabaseClient parameter, for the reason
// lib/storage/read.ts gives: signing has no org_id predicate, so the storage
// policy on the cookie-bound client is what decides who gets a link.

import { logWarn, stepOf } from "@/lib/log";
import { orgObjectPath, relObjectPath, SIGNED_URL_TTL_SECONDS } from "@/lib/storage/paths";
import { createClient } from "@/lib/supabase/server";

const BUCKET = "report-photos";

/** The key of a report's nth photo, counting from 0, as the phone stores it. */
export function reportPhotoKey(orgId: string, reportId: string, n: number): string {
  return orgObjectPath(orgId, relObjectPath("reports", reportId, `${n}.jpg`));
}

/**
 * A signed link for each photo of each report, by report id, in the order
 * the phone numbered them. A photo that isn't stored is left out: the upload
 * can fail, and the files go with the reporter's account. `orgId` must come
 * from a validated anchor. Never throws: a report without its photos still
 * has to render.
 */
export async function reportPhotoUrls(
  orgId: string,
  reports: ReadonlyArray<{ id: string; photo_count: number }>,
): Promise<Record<string, string[]>> {
  const urls: Record<string, string[]> = Object.fromEntries(reports.map((report) => [report.id, []]));
  const keys = reports.flatMap((report) =>
    Array.from({ length: report.photo_count }, (_, n) => ({ reportId: report.id, key: reportPhotoKey(orgId, report.id, n) })),
  );
  if (keys.length === 0) return urls;

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .createSignedUrls(keys.map((entry) => entry.key), SIGNED_URL_TTL_SECONDS);
    if (error || !data) {
      logWarn("reportPhotoUrls: batch signing failed", error ?? undefined, { step: stepOf(BUCKET) });
      return urls;
    }
    // Keyed by the response's path, never by position: the order is Storage's.
    const signed = new Map<string, string>();
    for (const entry of data) {
      if (entry.path && entry.signedUrl && !entry.error) signed.set(entry.path, entry.signedUrl);
    }
    for (const { reportId, key } of keys) {
      const url = signed.get(key);
      if (url) urls[reportId].push(url);
    }
  } catch (error) {
    logWarn("reportPhotoUrls: signing failed", error, { step: stepOf(BUCKET) });
  }
  return urls;
}
