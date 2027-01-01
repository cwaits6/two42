import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import { SIGNED_URL_TTL_SECONDS, groupPathsByBucket, orgObjectPath, relObjectPath } from "@/shared/storagePaths";

import type { WriteResult } from "./backend";
import type { HouseholdPhotoSaved } from "./churchHouseholdsBackend";

const ROUTE = "/profile/edit";
const HOUSEHOLD_ROUTE = "/profile/admin/households/[id]";

/** Signed links for stored photo values, by the stored value; a value that did not sign is absent. */
export type SignPhotos = (stored: string[]) => Promise<Map<string, string>>;

export type PhotoLinks = {
  /** The link for a stored value: a string, null when it failed to sign lately, undefined when not known. */
  cached(stored: string): string | null | undefined;
  /** Milliseconds until a stored value's link is dropped, or undefined when none is held. */
  expiresIn(stored: string): number | undefined;
  request(stored: string): Promise<string | null>;
  /** Drops a value whose object was replaced or removed, so the next request signs it again. */
  forget(stored: string): void;
  clear(): void;
  /** Calls the listener whenever a link is stored or dropped. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
};

/**
 * Signed links for stored photo values, each kept until shortly before it
 * expires so a row scrolled back into view reuses it. Requests made in the
 * same tick are signed together.
 */
export function createPhotoLinks({
  sign,
  now = Date.now,
  ttlMs,
  failMs,
}: {
  sign: SignPhotos;
  now?: () => number;
  ttlMs: number;
  failMs: number;
}): PhotoLinks {
  const entries = new Map<string, { url: string | null; until: number }>();
  const inflight = new Map<string, Promise<string | null>>();
  let batch: { keys: string[]; signed: Promise<Map<string, string>> } | null = null;
  const listeners = new Set<() => void>();

  function changed() {
    for (const listener of listeners) listener();
  }

  function cached(stored: string) {
    const entry = entries.get(stored);
    if (!entry) return undefined;
    if (entry.until > now()) return entry.url;
    entries.delete(stored);
    return undefined;
  }

  function nextBatch() {
    if (batch) return batch;
    const keys: string[] = [];
    const signed = Promise.resolve().then(() => {
      if (batch?.keys === keys) batch = null;
      return sign(keys);
    });
    batch = { keys, signed };
    return batch;
  }

  return {
    cached,

    expiresIn(stored) {
      const entry = entries.get(stored);
      return entry ? Math.max(0, entry.until - now()) : undefined;
    },

    request(stored) {
      const known = cached(stored);
      if (known !== undefined) return Promise.resolve(known);
      const pending = inflight.get(stored);
      if (pending) return pending;
      const into = nextBatch();
      into.keys.push(stored);
      const promise = into.signed
        .then(
          (links) => links.get(stored) ?? null,
          () => null,
        )
        .then((url) => {
          // forget() and clear() drop the entry, so a signing they made stale stores nothing.
          if (inflight.get(stored) === promise) {
            entries.set(stored, { url, until: now() + (url ? ttlMs : failMs) });
            inflight.delete(stored);
            changed();
          }
          return url;
        });
      inflight.set(stored, promise);
      return promise;
    },

    forget(stored) {
      entries.delete(stored);
      inflight.delete(stored);
      changed();
    },

    clear() {
      entries.clear();
      inflight.clear();
      batch = null;
      changed();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** A link is reused until this long before it expires, so an image never starts loading on a dying link. */
export const PHOTO_LINK_MARGIN_MS = 5 * 60 * 1000;

export const PHOTO_LINK_TTL_MS = SIGNED_URL_TTL_SECONDS * 1000 - PHOTO_LINK_MARGIN_MS;

/** How long a value that failed to sign shows initials before it is tried again. */
export const PHOTO_RETRY_MS = 5 * 60 * 1000;

/**
 * Signs stored public-URL values as the signed-in member, one call per
 * bucket. The storage read policy only signs keys under the member's own
 * church, so a value from anywhere else never gets a link.
 */
export async function signStoredPhotos(client: SupabaseClient, stored: string[]): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  const groups = groupPathsByBucket(stored);
  await Promise.all(
    Array.from(groups, async ([bucket, { indices, paths }]) => {
      const step = bucket.replace("-", "_");
      const { data, error } = await client.storage.from(bucket).createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
      if (error || !data) {
        logWarn("Photo links failed", error ?? undefined, { step });
        return;
      }
      // The response's order is the server's, so each link is matched to its value by path.
      const byPath = new Map<string, string>();
      for (const entry of data) {
        if (!entry.error && entry.signedUrl && entry.path) byPath.set(entry.path, entry.signedUrl);
      }
      if (byPath.size < paths.length) logWarn("Some photo links failed", undefined, { step });
      indices.forEach((slot, i) => {
        const url = byPath.get(paths[i]);
        if (url) links.set(stored[slot], url);
      });
    }),
  );
  return links;
}

const UPLOAD_FAILED = "Couldn't upload the photo. Try again.";
const REMOVE_FAILED = "Couldn't remove the photo. Try again.";
const AVATARS = "avatars";

/**
 * The signed-in member's church. Resolved per call, as the web app's
 * uploadImage() does, so a key is never built for a church the member has
 * since left; null when it can't be.
 */
async function requestOrg(client: SupabaseClient, route: string): Promise<string | null> {
  const { data, error } = await client.rpc("app_request_org_id");
  if (!error && typeof data === "string" && data) return data;
  logError("Photo church lookup failed", error ?? { code: "no_org" }, { route, step: "app_request_org_id" });
  return null;
}

/** The member's own photo key, `<org>/profiles/<id>/avatar.jpg`; null when the church can't be resolved. */
async function ownPhotoKey(client: SupabaseClient, userId: string): Promise<string | null> {
  const org = await requestOrg(client, ROUTE);
  return org && `${orgObjectPath(org, relObjectPath("profiles", userId, "avatar"))}.jpg`;
}

async function setOwnPhoto(client: SupabaseClient, userId: string, stored: string | null): Promise<boolean> {
  const { data, error } = await client.from("profiles").update({ avatar_url: stored }).eq("id", userId).select("id");
  // A refused update matches no rows and reports no error.
  if (!error && data && data.length > 0) return true;
  logError("Profile photo save failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "profiles" });
  return false;
}

/** Uploads a JPEG as the member's photo and points their profile at it. */
export async function uploadOwnPhoto(client: SupabaseClient, userId: string, jpeg: ArrayBuffer): Promise<WriteResult> {
  const key = await ownPhotoKey(client, userId);
  if (!key) return { ok: false, message: UPLOAD_FAILED };
  const bucket = client.storage.from(AVATARS);
  const { error } = await bucket.upload(key, jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
  if (error) {
    logError("Photo upload failed", error, { route: ROUTE, step: AVATARS });
    return { ok: false, message: UPLOAD_FAILED };
  }
  const stored = bucket.getPublicUrl(key).data.publicUrl;
  // The image is already replaced at its key, so a failed profile update still changes what is shown.
  return (await setOwnPhoto(client, userId, stored)) ? { ok: true } : { ok: false, message: UPLOAD_FAILED, changed: true };
}

/**
 * Clears the member's photo, then deletes it. Cleared first, so a failed
 * delete never leaves the profile pointing at a missing image; trying again
 * repeats both steps.
 */
export async function removeOwnPhoto(client: SupabaseClient, userId: string): Promise<WriteResult> {
  if (!(await setOwnPhoto(client, userId, null))) return { ok: false, message: REMOVE_FAILED };
  const key = await ownPhotoKey(client, userId);
  if (!key) return { ok: false, message: REMOVE_FAILED, changed: true };
  const { data, error } = await client.storage.from(AVATARS).remove([key]);
  if (error) {
    logError("Photo delete failed", error, { route: ROUTE, step: AVATARS });
    // The profile is already cleared, so the caller must reload even though this failed.
    return { ok: false, message: REMOVE_FAILED, changed: true };
  }
  // Already gone, or stored under an older key: the profile no longer points at it either way.
  if ((data?.length ?? 0) === 0) logWarn("Photo delete removed nothing", undefined, { route: ROUTE, step: AVATARS });
  return { ok: true };
}

const UPLOAD_HOUSEHOLD_FAILED = failureMessage("upload the household photo");
const REMOVE_HOUSEHOLD_FAILED = failureMessage("remove the household photo");

/** The key the web's Households page uses: `<org>/families/<id>/photo.jpg`. */
const householdPhotoKey = (org: string, householdId: string) => `${orgObjectPath(org, relObjectPath("families", householdId, "photo"))}.jpg`;

async function setHouseholdPhoto(client: SupabaseClient, org: string, householdId: string, stored: string | null): Promise<boolean> {
  const { data, error } = await client
    .from("family_units")
    .update({ photo_url: stored })
    .eq("org_id", org)
    .eq("id", householdId)
    .select("id");
  // A refused update matches no rows and reports no error.
  if (!error && data && data.length > 0) return true;
  logError("Household photo save failed", error ?? { code: "no_rows" }, { route: HOUSEHOLD_ROUTE, step: "family_units" });
  return false;
}

/** Uploads a JPEG as a household's photo, as a church admin, and points the household at it. */
export async function uploadHouseholdPhoto(client: SupabaseClient, householdId: string, jpeg: ArrayBuffer): Promise<HouseholdPhotoSaved> {
  const org = await requestOrg(client, HOUSEHOLD_ROUTE);
  if (!org) return { ok: false, message: UPLOAD_HOUSEHOLD_FAILED };
  const key = householdPhotoKey(org, householdId);
  const bucket = client.storage.from(AVATARS);
  const { error } = await bucket.upload(key, jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
  if (error) {
    logError("Household photo upload failed", error, { route: HOUSEHOLD_ROUTE, step: AVATARS });
    return { ok: false, message: UPLOAD_HOUSEHOLD_FAILED };
  }
  const stored = bucket.getPublicUrl(key).data.publicUrl;
  // The image is already replaced at its key, so a failed update still changes what is shown.
  return (await setHouseholdPhoto(client, org, householdId, stored))
    ? { ok: true, stored }
    : { ok: false, message: UPLOAD_HOUSEHOLD_FAILED, changed: true };
}

/**
 * Deletes a household's photo, then clears it from the household, in the web
 * page's order: cleared first, a failed delete would take away the button
 * needed to try again. Deleting a missing image is no error, so trying again
 * is safe.
 */
export async function removeHouseholdPhoto(client: SupabaseClient, householdId: string): Promise<WriteResult> {
  const org = await requestOrg(client, HOUSEHOLD_ROUTE);
  if (!org) return { ok: false, message: REMOVE_HOUSEHOLD_FAILED };
  const { data, error } = await client.storage.from(AVATARS).remove([householdPhotoKey(org, householdId)]);
  if (error) {
    logError("Household photo delete failed", error, { route: HOUSEHOLD_ROUTE, step: AVATARS });
    return { ok: false, message: REMOVE_HOUSEHOLD_FAILED };
  }
  if ((data?.length ?? 0) === 0) logWarn("Household photo delete removed nothing", undefined, { route: HOUSEHOLD_ROUTE, step: AVATARS });
  return (await setHouseholdPhoto(client, org, householdId, null))
    ? { ok: true }
    : { ok: false, message: REMOVE_HOUSEHOLD_FAILED, changed: true };
}
