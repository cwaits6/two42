import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import { AVATAR_EDGE } from "@/shared/avatarCrop";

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
