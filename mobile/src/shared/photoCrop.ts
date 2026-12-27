// Copied from lib/photoCrop.ts in the web app; keep the two in step.
/** The crop frame's size on screen; the picture always covers it. */
export type Frame = { width: number; height: number };

/**
 * Zoom is relative to the scale at which the picture just covers the frame.
 * x and y run from the frame's centre to the picture's centre, in frame
 * pixels, so a positive x shows more of the picture's left.
 */
export type CropState = { zoom: number; x: number; y: number };

/** The part of the picture the frame shows, in source pixels. */
export type SourceArea = { sx: number; sy: number; width: number; height: number };

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export const INITIAL_CROP: CropState = { zoom: 1, x: 0, y: 0 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Frame pixels per source pixel at the given zoom. */
export function coverScale(frame: Frame, w: number, h: number, zoom: number): number {
  return Math.max(frame.width / w, frame.height / h) * zoom;
}

/** Keeps the zoom in range and the picture covering the whole frame. */
export function clampToFrame(frame: Frame, state: CropState, w: number, h: number): CropState {
  const zoom = clamp(state.zoom, MIN_ZOOM, MAX_ZOOM);
  const s = coverScale(frame, w, h, zoom);
  const maxX = Math.max(0, (w * s - frame.width) / 2);
  const maxY = Math.max(0, (h * s - frame.height) / 2);
  return { zoom, x: clamp(state.x, -maxX, maxX), y: clamp(state.y, -maxY, maxY) };
}

/** Zooms about the frame's centre, so the point in the middle stays put. */
export function zoomInFrame(frame: Frame, state: CropState, nextZoom: number, w: number, h: number): CropState {
  const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
  const ratio = zoom / state.zoom;
  return clampToFrame(frame, { zoom, x: state.x * ratio, y: state.y * ratio }, w, h);
}

export function sourceArea(frame: Frame, w: number, h: number, state: CropState): SourceArea {
  const s = coverScale(frame, w, h, state.zoom);
  return {
    sx: w / 2 - (frame.width / 2 + state.x) / s,
    sy: h / 2 - (frame.height / 2 + state.y) / s,
    width: frame.width / s,
    height: frame.height / s,
  };
}

/** The saved size: the longer edge is at most `maxEdge`, and a smaller picture is never enlarged. */
export function outputSize(area: Pick<SourceArea, "width" | "height">, maxEdge: number): Frame {
  const shrink = Math.min(1, maxEdge / Math.max(area.width, area.height));
  return {
    width: Math.max(1, Math.round(area.width * shrink)),
    height: Math.max(1, Math.round(area.height * shrink)),
  };
}
