import { drawCrop } from "@/lib/drawCrop";
import {
  clampToFrame,
  coverScale,
  outputSize,
  sourceArea,
  zoomInFrame,
  type CropState,
  type Frame,
} from "@/lib/photoCrop";

export { INITIAL_CROP, MAX_ZOOM, MIN_ZOOM, type CropState } from "@/lib/photoCrop";

/** Longest edge of a saved profile photo, and uploadImage's avatar compression size. */
export const AVATAR_EDGE = 400;
/** On-screen edge of the square crop frame, in CSS pixels. */
export const VIEWPORT = 288;
export const AVATAR_FRAME: Frame = { width: VIEWPORT, height: VIEWPORT };

export type SourceRect = { sx: number; sy: number; side: number };

/** Frame pixels per source pixel at the given zoom. */
export function displayScale(w: number, h: number, zoom: number): number {
  return coverScale(AVATAR_FRAME, w, h, zoom);
}

/** Keeps the zoom in range and the picture covering the whole frame. */
export function clampCrop(state: CropState, w: number, h: number): CropState {
  return clampToFrame(AVATAR_FRAME, state, w, h);
}

/** Zooms about the frame's centre, so the point in the middle stays put. */
export function zoomCrop(state: CropState, nextZoom: number, w: number, h: number): CropState {
  return zoomInFrame(AVATAR_FRAME, state, nextZoom, w, h);
}

/** The square of the source picture, in source pixels, that the frame shows. */
export function sourceRect(w: number, h: number, state: CropState): SourceRect {
  const { sx, sy, width } = sourceArea(AVATAR_FRAME, w, h, state);
  return { sx, sy, side: width };
}

/** A picture smaller than the saved size is kept at its own size, never enlarged. */
export function outputEdge(side: number): number {
  return outputSize({ width: side, height: side }, AVATAR_EDGE).width;
}

export async function renderCrop(img: HTMLImageElement, state: CropState): Promise<File> {
  const { sx, sy, side } = sourceRect(img.naturalWidth, img.naturalHeight, state);
  const edge = outputEdge(side);
  return drawCrop(img, { sx, sy, width: side, height: side }, { width: edge, height: edge }, "avatar.jpg");
}
