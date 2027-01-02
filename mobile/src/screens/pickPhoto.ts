import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import { DEMO_MODE } from "@/config";
import { demoPickedPhoto } from "@/demo/photos";
import { AVATAR_EDGE } from "@/shared/avatarCrop";
import type { Frame, SourceArea } from "@/shared/photoCrop";

/** The bytes of base64 text. */
export function base64Bytes(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * A square photo the member chooses from their library, as a JPEG no larger
 * than the web app saves a profile photo; null when they cancel. iOS crops
 * the choice to a square itself.
 */
export async function pickSquareJpeg(): Promise<ArrayBuffer | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: "images",
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  const asset = picked.canceled ? null : picked.assets[0];
  if (!asset) return null;
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > AVATAR_EDGE) {
    context.resize(asset.width >= asset.height ? { width: AVATAR_EDGE } : { height: AVATAR_EDGE });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.9, base64: true });
  if (!saved.base64) throw new Error("photo has no data");
  return base64Bytes(saved.base64);
}

/** A picked photo, turned the right way up. */
export type PickedPhoto = { uri: string; width: number; height: number };

/** A cropped JPEG: its file to show, and its bytes to upload. */
export type CroppedPhoto = { uri: string; jpeg: ArrayBuffer };

/** Longer edge kept of a picked photo: enough to zoom in on, without holding a camera's full size in memory. */
const PICKED_EDGE = 4096;

/**
 * A photo the member chooses from their library, not cropped; null when they cancel. It is drawn once before its
 * size is read, since a photo taken sideways reports the size it was stored in and not the one it shows in.
 */
export async function pickPhoto(): Promise<PickedPhoto | null> {
  let uri: string | undefined;
  if (DEMO_MODE) {
    // The demo build's simulator runs can't drive the system picker, so it gives the bundled photo.
    uri = demoPickedPhoto();
  } else {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: "images", quality: 1, exif: false });
    uri = picked.canceled ? undefined : picked.assets[0]?.uri;
  }
  if (!uri) return null;
  const image = await ImageManipulator.manipulate(uri, { maxWidth: PICKED_EDGE, maxHeight: PICKED_EDGE }).renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

// The limits of the web's uploadImage() for a household's photo.
const HOUSEHOLD_EDGE = 1000;
const HOUSEHOLD_MAX_BYTES = 512 * 1024;

/** A household's photo the church admin chooses from their library, whole, as a JPEG; null when they cancel. */
export async function pickHouseholdJpeg(): Promise<ArrayBuffer | null> {
  const photo = await pickPhoto();
  if (!photo) return null;
  const scale = Math.min(1, HOUSEHOLD_EDGE / Math.max(photo.width, photo.height));
  const size = { width: Math.max(1, Math.round(photo.width * scale)), height: Math.max(1, Math.round(photo.height * scale)) };
  const whole = { sx: 0, sy: 0, width: photo.width, height: photo.height };
  return (await cropToJpeg(photo, whole, size, HOUSEHOLD_MAX_BYTES)).jpeg;
}

/** The part of a picked photo in `area`, as a JPEG of `size` and at most `maxBytes`. */
export async function cropToJpeg(photo: PickedPhoto, area: SourceArea, size: Frame, maxBytes: number): Promise<CroppedPhoto> {
  // Whole pixels inside the photo: a rounding error past its edge fails the crop.
  const originX = Math.min(Math.max(0, Math.round(area.sx)), photo.width - 1);
  const originY = Math.min(Math.max(0, Math.round(area.sy)), photo.height - 1);
  const image = await ImageManipulator.manipulate(photo.uri)
    .crop({
      originX,
      originY,
      width: Math.max(1, Math.min(Math.round(area.width), photo.width - originX)),
      height: Math.max(1, Math.min(Math.round(area.height), photo.height - originY)),
    })
    .resize(size)
    .renderAsync();
  for (const compress of [0.85, 0.7, 0.5, 0.3]) {
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    if (!saved.base64) throw new Error("photo has no data");
    const jpeg = base64Bytes(saved.base64);
    if (jpeg.byteLength <= maxBytes) return { uri: saved.uri, jpeg };
  }
  throw new Error("photo is too large");
}
