import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";

import { logError, logWarn } from "@/log";
import { cancelRefusal } from "@/shared/cancelled";
import { COVER_REMOVE_FAILED, COVER_UPLOAD_FAILED, type CoverColumns, type CoverShape } from "@/shared/coverPhoto";
import { failureMessage } from "@/shared/errorCopy";
import { orgObjectPath, relObjectPath } from "@/shared/storagePaths";

import { ReadError, unreadParts, type WriteResult } from "./backend";
import { cancelledSaveLine } from "./cancelledEvents";
import { callWeb, field } from "./householdWrites";
import { signStoredPhotos } from "./photos";
import type { Event, Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar";
const EDIT_ROUTE = "/g/[groupId]/calendar/[id]/edit";
const BUCKET = "event-images";
/** Roots are read by id in the address, so a long list goes in parts. */
const ROOTS_AT_ONCE = 100;

export const COVER_COLUMNS = "cover_photo_url, cover_photo_shape, cover_photo_description";

/** An event's cover photo. `rootEventId` is always the event itself or its series, never one date of it. */
export type CoverPhotoBackend = {
  /** Uploads the cropped JPEG as a new file, then points the event at it. The photo it had stays until that is done. */
  saveCoverPhoto(
    viewer: Viewer,
    groupId: string,
    rootEventId: string,
    photo: { jpeg: ArrayBuffer; shape: CoverShape },
    description: string | null,
  ): Promise<WriteResult>;
  /** A stored photo's own bytes with a file to show, for a new event to start from; throws ReadError when it couldn't be downloaded. */
  coverFile(storedUrl: string): Promise<{ uri: string; jpeg: ArrayBuffer }>;
  /** Changes the description of the photo the form showed; refused when another host has changed or removed it. */
  describeCoverPhoto(viewer: Viewer, groupId: string, rootEventId: string, storedUrl: string, description: string | null): Promise<WriteResult>;
  removeCoverPhoto(viewer: Viewer, groupId: string, rootEventId: string): Promise<WriteResult>;
};

/**
 * Has the web app delete the files that no event points at any more. Fire and forget: a photo is replaced or
 * removed once its event says so, and the nightly job deletes what is left.
 */
export function cleanUpEventPhotos(client: SupabaseClient): void {
  const context = { route: ROUTE, step: "event_photo_clean_up" };
  callWeb(client, "/api/events/photos/clean-up", { method: "POST" }).then(
    (answer) => {
      if (answer !== "signedOut" && answer.status === 200 && field(answer.body, "ok") === true) return;
      logWarn("Event photo clean-up refused", { status: answer === "signedOut" ? 401 : answer.status }, context);
    },
    (error) => logWarn("Event photo clean-up got no answer", error, context),
  );
}

async function setCover(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  columns: CoverColumns,
  failed: string,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("events")
    .update(columns)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", eventId)
    .select("id");
  // An update that matched no row reports no error.
  if (!error && (data ?? []).length > 0) {
    cleanUpEventPhotos(client);
    return { ok: true };
  }
  logError("Cover photo save failed", error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "events", ids: { event: eventId } });
  const cancelled = error ? cancelRefusal(error.code) : await cancelledSaveLine(client, viewer, groupId, eventId);
  return { ok: false, message: cancelled ?? failed };
}

export async function saveCoverPhoto(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  photo: { jpeg: ArrayBuffer; shape: CoverShape },
  description: string | null,
): Promise<WriteResult> {
  const ids = { event: eventId };
  // Resolved per call, so a key is never built for a church the member has since left.
  const { data: org, error: orgError } = await client.rpc("app_request_org_id");
  if (orgError || typeof org !== "string" || !org) {
    logError("Photo church lookup failed", orgError ?? { code: "no_org" }, { route: EDIT_ROUTE, step: "app_request_org_id", ids });
    return { ok: false, message: COVER_UPLOAD_FAILED };
  }
  const key = `${orgObjectPath(org, relObjectPath("events", eventId, randomUUID()))}.jpg`;
  const bucket = client.storage.from(BUCKET);
  const { error } = await bucket.upload(key, photo.jpeg, { contentType: "image/jpeg", upsert: false, cacheControl: "3600" });
  if (error) {
    logError("Cover photo upload failed", error, { route: EDIT_ROUTE, step: "event_images", ids });
    return { ok: false, message: COVER_UPLOAD_FAILED };
  }
  // On a failure the new file stays: the write may have landed without its answer, and the nightly job removes a file no event uses.
  return setCover(
    client,
    viewer,
    groupId,
    eventId,
    { cover_photo_url: bucket.getPublicUrl(key).data.publicUrl, cover_photo_shape: photo.shape, cover_photo_description: description },
    COVER_UPLOAD_FAILED,
  );
}

export async function coverFile(client: SupabaseClient, storedUrl: string): Promise<{ uri: string; jpeg: ArrayBuffer }> {
  const step = "download_cover";
  const link = (await signStoredPhotos(client, [storedUrl])).get(storedUrl);
  if (!link) throw new ReadError(logError("Cover photo download failed", { code: "no_link" }, { route: "/g/[groupId]/calendar/new", step }), { code: "no_link" });
  try {
    const file = await File.downloadFileAsync(link, new File(Paths.cache, `cover-${randomUUID()}.jpg`));
    return { uri: file.uri, jpeg: await file.arrayBuffer() };
  } catch (error) {
    throw new ReadError(logError("Cover photo download failed", error, { route: "/g/[groupId]/calendar/new", step }), error);
  }
}

export async function describeCoverPhoto(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  storedUrl: string,
  description: string | null,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("events")
    .update({ cover_photo_description: description })
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", eventId)
    .eq("cover_photo_url", storedUrl)
    .select("id");
  if (!error && (data ?? []).length > 0) return { ok: true };
  logError("Cover photo description save failed", error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "events", ids: { event: eventId } });
  const cancelled = error ? cancelRefusal(error.code) : await cancelledSaveLine(client, viewer, groupId, eventId);
  return { ok: false, message: cancelled ?? failureMessage("save the event") };
}

/** Copies each event's cover photo onto its dates that were saved on their own, whose rows never hold one. */
export function withCovers(rows: readonly Event[], roots: readonly (CoverColumns & { id: string })[] = []): Event[] {
  const byId = new Map<string, CoverColumns>([...roots, ...rows.filter((row) => !row.series_id)].map((root) => [root.id, root]));
  return rows.map((row) => {
    const root = row.series_id ? byId.get(row.series_id) : undefined;
    return root
      ? {
          ...row,
          cover_photo_url: root.cover_photo_url,
          cover_photo_shape: root.cover_photo_shape,
          cover_photo_description: root.cover_photo_description,
        }
      : row;
  });
}

/**
 * withCovers(), reading the events that are not among the rows. They are never added to the rows, where they
 * would show as dates. One that couldn't be read shows its dates with the photo they had, if any.
 */
export async function attachCovers(client: SupabaseClient, viewer: Viewer, groupId: string, rows: readonly Event[]): Promise<Event[]> {
  const held = new Set(rows.filter((row) => !row.series_id).map((row) => row.id));
  const missing = [...new Set(rows.flatMap((row) => (row.series_id && !held.has(row.series_id) ? [row.series_id] : [])))];
  const parts = Array.from({ length: Math.ceil(missing.length / ROOTS_AT_ONCE) }, (_, i) => missing.slice(i * ROOTS_AT_ONCE, (i + 1) * ROOTS_AT_ONCE));
  const failed = new Map<string, unknown>();
  const roots = await Promise.all(
    parts.map(async (ids) => {
      const { data, error } = await client
        .from("events")
        .select(`id, ${COVER_COLUMNS}`)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .in("id", ids);
      if (error) {
        logWarn("Cover photos of moved dates read failed", error, { route: ROUTE, step: "events" });
        for (const id of ids) failed.set(id, error);
      }
      return (data ?? []) as (CoverColumns & { id: string })[];
    }),
  );
  return withCovers(rows, roots.flat()).map((row) => {
    const error = row.series_id ? failed.get(row.series_id) : null;
    return error ? { ...row, ...unreadParts([error, "cover_photo_url", "cover_photo_shape", "cover_photo_description"]) } : row;
  });
}

export function createSupabaseCoverPhoto(client: SupabaseClient): CoverPhotoBackend {
  return {
    saveCoverPhoto: (viewer, groupId, eventId, photo, description) => saveCoverPhoto(client, viewer, groupId, eventId, photo, description),
    coverFile: (storedUrl) => coverFile(client, storedUrl),
    describeCoverPhoto: (viewer, groupId, eventId, storedUrl, description) =>
      describeCoverPhoto(client, viewer, groupId, eventId, storedUrl, description),
    removeCoverPhoto: (viewer, groupId, eventId) =>
      setCover(client, viewer, groupId, eventId, { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null }, COVER_REMOVE_FAILED),
  };
}
