// Server-context deletes, for a caller with no browser session. Browser
// components use deleteImage() in lib/storage/upload.ts.
//
// This module imports @/lib/supabase/server and therefore next/headers, so it
// must never be imported from a "use client" module. It owns its client and
// never accepts a SupabaseClient parameter, for the reason lib/storage/read.ts
// gives. The service client ignores the org partition on storage.objects, so the
// check against orgId here is what stands in for the isolation policy.

import { createServiceClient } from "@/lib/supabase/server";
import { keyIsInAnotherOrg, STORAGE_KINDS, type StorageBucket } from "@/lib/storage/paths";
import { logError, type LogContext, stepOf } from "@/lib/log";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A key as the ids in it, never the path: the kind and the row the object
 * belongs to are enough to find its folder without listing the org's.
 */
function keyContext(orgId: string, key: string): LogContext {
  const segments = key.split("/");
  const kind = segments.find((segment) => STORAGE_KINDS.some((known) => known === segment));
  const ids = segments.filter((segment) => UUID.test(segment));
  return {
    step: kind && stepOf(kind),
    ids: { org: orgId, keyOrg: ids.length > 1 ? ids[0] : undefined, entity: ids.at(-1) },
  };
}

type Refuses = (key: string, orgId: string) => boolean;

/** Storage removes at most this many keys in one call. */
export const REMOVE_BATCH = 1000;
/** Keys per delete of pending rows: they travel in the query string. */
const CLEAR_BATCH = 100;

async function removeObjects(
  bucket: StorageBucket,
  refuses: Refuses,
  orgId: string,
  keys: string[],
  clearsPending: boolean,
): Promise<string[]> {
  const allowed = keys.filter((key) => !refuses(key, orgId));
  const refused = keys.filter((key) => refuses(key, orgId));
  for (const key of refused) {
    logError("removeStoredObjects: refused a key outside org", undefined, keyContext(orgId, key));
  }
  if (allowed.length === 0) return refused;

  const asked = new Set(allowed);
  const removed = new Set<string>();
  try {
    const service = await createServiceClient();
    for (let start = 0; start < allowed.length; start += REMOVE_BATCH) {
      const batch = allowed.slice(start, start + REMOVE_BATCH);
      try {
        // org-anchor: storage.objects has no org_id; the keys were checked against orgId above
        const { data, error } = await service.storage.from(bucket).remove(batch);
        if (error) {
          logError("removeStoredObjects: remove failed", error, {
            step: stepOf(bucket),
            ids: { org: orgId, keys: batch.length },
          });
        } else {
          for (const object of data ?? []) if (asked.has(object.name)) removed.add(object.name);
        }
      } catch (err) {
        logError("removeStoredObjects", err, { step: stepOf(bucket) });
      }
    }

    // A row left here after its file went is cleared by the nightly job, which
    // finds the file already gone.
    const confirmed = [...removed];
    for (let start = 0; clearsPending && start < confirmed.length; start += CLEAR_BATCH) {
      const { error } = await service
        .from("storage_cleanup_pending")
        .delete()
        .eq("org_id", orgId)
        .eq("bucket", bucket)
        .in("object_key", confirmed.slice(start, start + CLEAR_BATCH));
      if (error) {
        logError("removeStoredObjects: pending rows not cleared", error, {
          step: stepOf(bucket),
          ids: { org: orgId },
        });
      }
    }
  } catch (err) {
    logError("removeStoredObjects", err, { step: stepOf(bucket) });
  }

  const left = allowed.filter((key) => !removed.has(key));
  for (const key of left) {
    logError("removeStoredObjects: still stored in org", undefined, keyContext(orgId, key));
  }
  return [...refused, ...left];
}

/**
 * Removes objects from the avatars bucket. `orgId` must come from a validated
 * anchor. A key from before org partitioning names no org, so it's accepted as
 * given: pass only keys found from a row already scoped to that org.
 *
 * @returns the keys still stored. Never throws, because the caller has already
 *   committed the deletion these belong to and has to report this as it is.
 */
export function removeAvatarObjects(orgId: string, keys: string[]): Promise<string[]> {
  return removeObjects("avatars", keyIsInAnotherOrg, orgId, keys, false);
}

/**
 * Removes message photos from the message-photos bucket. `orgId` must come from
 * a validated anchor. Every key there is `<org_id>/messages/…`, so anything
 * else is refused: no key predates org partitioning in this bucket. Each key
 * Storage confirms removed loses its storage_cleanup_pending row; the nightly
 * clean-up-expired-data job retries the rest.
 *
 * @returns the keys still stored. Never throws, for the reason above.
 */
export function removeMessagePhotoObjects(orgId: string, keys: string[]): Promise<string[]> {
  return removeObjects(
    "message-photos",
    (key, org) => !key.startsWith(`${org}/messages/`),
    orgId,
    keys,
    true,
  );
}

/**
 * Removes report photos from the report-photos bucket, as
 * removeMessagePhotoObjects() does for message photos. Every key there is
 * `<org_id>/reports/…`, so anything else is refused.
 *
 * @returns the keys still stored. Never throws, for the reason above.
 */
export function removeReportPhotoObjects(orgId: string, keys: string[]): Promise<string[]> {
  return removeObjects(
    "report-photos",
    (key, org) => !key.startsWith(`${org}/reports/`),
    orgId,
    keys,
    true,
  );
}

/** How many waiting files one call removes; the nightly job removes the rest. */
const PENDING_FILES = 100;

/**
 * Removes the church's files of one bucket that wait in storage_cleanup_pending.
 * A trigger wrote each of those rows, so this can only remove a file its event
 * or team page has already stopped using. The newest go first: a row the nightly
 * job has yet to clear must not hold up the file the caller just let go of.
 */
async function removePending(bucket: StorageBucket, refuses: Refuses, orgId: string): Promise<string[]> {
  try {
    const service = await createServiceClient();
    const { data, error } = await service
      .from("storage_cleanup_pending")
      .select("object_key")
      .eq("org_id", orgId)
      .eq("bucket", bucket)
      .order("created_at", { ascending: false })
      .limit(PENDING_FILES);
    if (error) {
      logError("removePending: read failed", error, { step: stepOf(bucket), ids: { org: orgId } });
      return [];
    }
    return await removeObjects(
      bucket,
      refuses,
      orgId,
      data.map((row) => row.object_key),
      true,
    );
  } catch (err) {
    logError("removePending", err, { step: stepOf(bucket), ids: { org: orgId } });
    return [];
  }
}

/**
 * Removes the church's event photos that a changed or removed cover photo, or a
 * deleted event, left waiting. Every key there is `<org_id>/events/…`, so
 * anything else is refused. `orgId` must come from a validated anchor.
 *
 * @returns the keys still stored. Never throws, for the reason above.
 */
export function removePendingEventPhotos(orgId: string): Promise<string[]> {
  return removePending("event-images", (key, org) => !key.startsWith(`${org}/events/`), orgId);
}

const outsideTeams: Refuses = (key, org) => !key.startsWith(`${org}/teams/`);

/**
 * Removes the church's PDFs that a deleted item, team or group left waiting.
 * Every key there is `<org_id>/teams/…`, so anything else is refused. `orgId`
 * must come from a validated anchor.
 *
 * @returns the keys still stored. Never throws, for the reason above.
 */
export function removePendingTeamFiles(orgId: string): Promise<string[]> {
  return removePending("team-files", outsideTeams, orgId);
}

/**
 * Removes one upload for a team's page that was refused, so no item lists it.
 * `orgId` must come from a validated anchor. The nightly job removes one that
 * stays.
 */
export function removeTeamFile(orgId: string, key: string): Promise<string[]> {
  return removeObjects("team-files", outsideTeams, orgId, [key], false);
}
