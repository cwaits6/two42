import type { SupabaseClient } from "@supabase/supabase-js";
import { AESEncryptionKey, AESKeySize, AESSealedData, aesDecryptAsync, aesEncryptAsync } from "expo-crypto";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { logWarn } from "@/log";

import { fitWithin, PHOTO_BUCKET, type PhotoDeps, type Resize } from "./photos";
import { MESSAGES_ROUTE } from "./server";

/** React Native's Blob has no arrayBuffer(); its FileReader reads one. */
function blobBytes(blob: Blob): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result instanceof ArrayBuffer ? new Uint8Array(reader.result) : null);
    reader.onerror = () => resolve(null);
    reader.readAsArrayBuffer(blob);
  });
}

export const resizePhoto: Resize = async (source, edge, quality) => {
  const context = ImageManipulator.manipulate(source.uri);
  const { w, h } = fitWithin(source.width, source.height, edge);
  if (w !== source.width || h !== source.height) context.resize({ width: w, height: h });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
  return { uri: saved.uri, w: saved.width, h: saved.height, size: new File(saved.uri).size ?? 0 };
};

export async function discardPhoto(uri: string): Promise<void> {
  const file = new File(uri);
  if (file.exists) file.delete();
}

export function nativePhotoDeps(client: SupabaseClient): PhotoDeps {
  const bucket = () => client.storage.from(PHOTO_BUCKET);
  return {
    crypto: {
      async newKey() {
        return (await AESEncryptionKey.generate(AESKeySize.AES256)).encoded("base64");
      },
      async seal(plain, key) {
        const sealed = await aesEncryptAsync(plain, await AESEncryptionKey.import(key, "base64"));
        return sealed.combined();
      },
      async open(sealed, key) {
        return aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(key, "base64"));
      },
    },
    disk: {
      read: (uri) => new File(uri).bytes(),
      async write(uri, bytes) {
        const file = new File(uri);
        if (!file.exists) file.create();
        file.write(bytes);
      },
      exists: async (uri) => new File(uri).exists,
      async remove(uri) {
        const file = new File(uri);
        if (file.exists) file.delete();
      },
    },
    storage: {
      async upload(key, sealed) {
        const { error } = await bucket().upload(key, sealed.slice().buffer, { contentType: "application/octet-stream", upsert: false });
        if (!error) return "ok";
        // An earlier try whose answer was lost stored it; the key is this phone's own random id.
        const status = (error as { statusCode?: string | number }).statusCode;
        if (String(status) === "409" || /already exists/i.test(error.message)) return "exists";
        logWarn("Photo upload failed", { code: String(status ?? "unknown") }, { route: MESSAGES_ROUTE, step: "photo_upload" });
        return "failed";
      },
      async download(key) {
        const { data, error } = await bucket().download(key);
        if (error || !data) {
          logWarn("Photo download failed", { code: "download" }, { route: MESSAGES_ROUTE, step: "photo_download" });
          return null;
        }
        return blobBytes(data);
      },
      async remove(keys) {
        const { error } = await bucket().remove(keys);
        if (error) logWarn("Photo not removed", { code: "remove" }, { route: MESSAGES_ROUTE, step: "photo_remove" });
        return !error;
      },
    },
  };
}
