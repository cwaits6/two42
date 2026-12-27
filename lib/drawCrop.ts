import type { Frame, SourceArea } from "@/lib/photoCrop";

/**
 * Draws one area of a picture to a JPEG. Browsers apply a photo's rotation flag
 * when decoding into an <img>, and the canvas output carries no flag, so the
 * saved picture is upright and is not rotated again on compression.
 */
export async function drawCrop(img: HTMLImageElement, area: SourceArea, size: Frame, name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  // JPEG has no transparency, and a canvas saves what is clear as black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, area.sx, area.sy, area.width, area.height, 0, 0, size.width, size.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("Canvas produced no image");
  return new File([blob], name, { type: "image/jpeg" });
}
