import { orgObjectPath, relObjectPath } from "@/shared/storagePaths";

import { PHOTO_EDGE } from "./content";
import type { Folder } from "./files";
import type { StoredPhoto } from "./store";
import type { PickedPhoto } from "./types";

export const PHOTO_BUCKET = "message-photos";
/** The bucket's file size limit. A sealed photo adds its nonce and tag to the JPEG. */
export const STORED_MAX = 3_145_728;
const SEAL_OVERHEAD = 28;

/** Each try is smaller than the one before; a photo too detailed for all of them isn't sent. */
export const PREPARE_STEPS = [
  { edge: PHOTO_EDGE, quality: 0.85 },
  { edge: PHOTO_EDGE, quality: 0.7 },
  { edge: 1600, quality: 0.7 },
] as const;

/** Re-encodes an image as a JPEG whose longest edge is at most `edge`. Re-encoding drops location and camera data. */
export type Resize = (
  source: { uri: string; width: number; height: number },
  edge: number,
  quality: number,
) => Promise<PickedPhoto & { size: number }>;

/**
 * A photo resized and re-encoded to send, or null when even the smallest try is over the bucket's limit.
 * Each try over the limit is a plain JPEG, so `discard` removes it.
 */
export async function preparePhoto(
  source: { uri: string; width: number; height: number },
  resize: Resize,
  discard: (uri: string) => Promise<void>,
): Promise<PickedPhoto | null> {
  for (const step of PREPARE_STEPS) {
    const out = await resize(source, step.edge, step.quality);
    if (out.size + SEAL_OVERHEAD <= STORED_MAX) return { uri: out.uri, w: out.w, h: out.h };
    await discard(out.uri).catch(() => undefined);
  }
  return null;
}

/** The longest edge brought down to `edge`, keeping the shape. */
export function fitWithin(width: number, height: number, edge: number): { w: number; h: number } {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

/** AES-256-GCM, one key per photo. A sealed photo is its nonce, ciphertext and tag together. */
export type PhotoCrypto = {
  /** A fresh key, base64. */
  newKey(): Promise<string>;
  seal(plain: Uint8Array, key: string): Promise<Uint8Array>;
  /** Throws when the key is wrong or the file was changed. */
  open(sealed: Uint8Array, key: string): Promise<Uint8Array>;
};

/** Files by absolute uri. */
export type PhotoDisk = {
  read(uri: string): Promise<Uint8Array>;
  write(uri: string, bytes: Uint8Array): Promise<void>;
  exists(uri: string): Promise<boolean>;
  remove(uri: string): Promise<void>;
};

/** `exists`: a file is already at the key, which only an earlier try of the same upload puts there. */
export type Uploaded = "ok" | "exists" | "failed";

/** The message-photos bucket, as the signed-in member. Keys are always built by `photoKey`. */
export type PhotoStorage = {
  upload(key: string, sealed: Uint8Array): Promise<Uploaded>;
  download(key: string): Promise<Uint8Array | null>;
  remove(keys: string[]): Promise<boolean>;
};

export type PhotoDeps = { crypto: PhotoCrypto; disk: PhotoDisk; storage: PhotoStorage };

/** `<org_id>/messages/<conversation_id>/<file id>`: the layout the bucket's policies check, segment by segment. */
export function photoKey(orgId: string, conversationId: string, fileId: string): string {
  return orgObjectPath(orgId, relObjectPath("messages", conversationId, fileId));
}

const JPEG_START = [0xff, 0xd8, 0xff];

export function isJpeg(bytes: Uint8Array): boolean {
  return JPEG_START.every((b, i) => bytes[i] === b);
}

/**
 * One person's message photos on this phone. Opened copies live in the
 * messages folder, under `<profile_id>/photos/<conversation_id>/`, so they go
 * with the conversation, at sign-out and with the account.
 */
export function createPhotos(deps: PhotoDeps, folder: Folder, who: { profileId: string; orgId: string }, newId: () => string) {
  const { crypto, disk, storage } = deps;
  const dir = (conversationId: string) => `${who.profileId}/photos/${conversationId}`;
  const uriOf = (conversationId: string, fileId: string) => `file://${folder.root()}/${dir(conversationId)}/${fileId}.jpg`;
  // An open still downloading when its photo, conversation or session goes must not write the plain copy back.
  const dropped = new Set<string>();
  const forgotten = new Map<string, number>();
  let closed = false;

  return {
    uriOf,

    /** Copies a picked photo into the conversation's folder and gives it a key, before anything is uploaded. */
    async keep(conversationId: string, picked: PickedPhoto): Promise<StoredPhoto> {
      const id = newId();
      const key = await crypto.newKey();
      await folder.prepare(dir(conversationId));
      // The resized JPEG the picker left is plain; only the copy in the protected folder stays.
      const uri = uriOf(conversationId, id);
      try {
        const bytes = await disk.read(picked.uri);
        if (closed) throw new Error("Messages closed");
        await disk.write(uri, bytes);
      } catch (error) {
        await disk.remove(uri).catch(() => undefined);
        throw error;
      } finally {
        await disk.remove(picked.uri).catch(() => undefined);
      }
      return { id, path: photoKey(who.orgId, conversationId, id), key, w: picked.w, h: picked.h, uploaded: false };
    },

    /** Seals the kept photo with its key and stores it. True once it is in the bucket. */
    async upload(conversationId: string, photo: StoredPhoto): Promise<boolean> {
      const sealed = await crypto.seal(await disk.read(uriOf(conversationId, photo.id)), photo.key);
      return (await storage.upload(photo.path, sealed)) !== "failed";
    },

    /** The opened photo's uri: here already, or fetched and opened now. Null when that fails. */
    async open(conversationId: string, photo: StoredPhoto): Promise<string | null> {
      const uri = uriOf(conversationId, photo.id);
      // Read before any wait, so a forget during the exists check still stops the write.
      const times = forgotten.get(conversationId) ?? 0;
      if (await disk.exists(uri)) return uri;
      const wanted = () => !closed && !dropped.has(photo.id) && (forgotten.get(conversationId) ?? 0) === times;
      const sealed = await storage.download(photo.path);
      if (!sealed) return null;
      let plain: Uint8Array;
      try {
        plain = await crypto.open(sealed, photo.key);
      } catch {
        return null;
      }
      // Whatever the sender's phone put in, only a JPEG is shown.
      if (!isJpeg(plain) || !wanted()) return null;
      await folder.prepare(dir(conversationId));
      if (!wanted()) return null;
      await disk.write(uri, plain);
      // A drop or forget during the write ran its removal before the file existed.
      if (!wanted()) {
        await disk.remove(uri).catch(() => undefined);
        return null;
      }
      return uri;
    },

    /** Removes opened copies from this phone. */
    async drop(conversationId: string, fileIds: string[]): Promise<void> {
      for (const id of fileIds) dropped.add(id);
      await Promise.allSettled(fileIds.map((id) => folder.remove(`${dir(conversationId)}/${id}.jpg`)));
    },

    /** Called as the conversation's folder is removed: photos still opening for it are not written. */
    forget(conversationId: string): void {
      forgotten.set(conversationId, (forgotten.get(conversationId) ?? 0) + 1);
    },

    /** Called at sign-out, before the messages folder is wiped. */
    close(): void {
      closed = true;
    },

    /** Removes the viewer's own uploaded files from the bucket. */
    removeStored: (keys: string[]) => (keys.length > 0 ? storage.remove(keys) : Promise.resolve(true)),
  };
}

export type Photos = ReturnType<typeof createPhotos>;
