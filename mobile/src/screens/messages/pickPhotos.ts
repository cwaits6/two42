import * as ImagePicker from "expo-image-picker";

import { DEMO_MODE } from "@/config";
import { preparePhoto } from "@/data/messages/photos";
import { discardPhoto, resizePhoto } from "@/data/messages/photosNative";
import type { PickedPhoto } from "@/data/messages/types";
import { demoMessagePhoto } from "@/demo/photos";

/**
 * `tooLarge`: how many chosen photos were too detailed to send even at the smallest size.
 * `failed`: how many couldn't be read or resized at all.
 */
export type Picked = { photos: PickedPhoto[]; tooLarge: number; failed?: number } | { denied: true };

async function prepare(assets: ImagePicker.ImagePickerAsset[]): Promise<Picked> {
  const photos: PickedPhoto[] = [];
  let tooLarge = 0;
  let failed = 0;
  for (const asset of assets) {
    const ready = await preparePhoto({ uri: asset.uri, width: asset.width, height: asset.height }, resizePhoto, discardPhoto).catch(() => undefined);
    if (ready) photos.push(ready);
    else if (ready === null) tooLarge += 1;
    else failed += 1;
  }
  return { photos, tooLarge, failed };
}

// The demo build's simulator runs can't drive the system picker or a camera, so both give the bundled photo.
function demoPick(): Picked {
  const photo = demoMessagePhoto();
  return { photos: photo ? [photo] : [], tooLarge: 0 };
}

/** Deletes prepared photos that won't be sent; the demo build's bundled photo stays. */
export function discardPicked(photos: readonly PickedPhoto[]): void {
  if (DEMO_MODE) return;
  for (const photo of photos) void discardPhoto(photo.uri).catch(() => undefined);
}

/** Up to `limit` photos from the library, each resized and re-encoded to send. */
export async function choosePhotos(limit: number): Promise<Picked> {
  if (DEMO_MODE) return demoPick();
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: "images",
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    quality: 1,
    exif: false,
  });
  return picked.canceled ? { photos: [], tooLarge: 0 } : prepare(picked.assets.slice(0, limit));
}

/** A photo taken now. `denied` when the person has turned off two42's camera access. */
export async function takePhoto(): Promise<Picked> {
  if (DEMO_MODE) return demoPick();
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { denied: true };
  const taken = await ImagePicker.launchCameraAsync({ mediaTypes: "images", quality: 1, exif: false });
  return taken.canceled ? { photos: [], tooLarge: 0 } : prepare(taken.assets.slice(0, 1));
}
