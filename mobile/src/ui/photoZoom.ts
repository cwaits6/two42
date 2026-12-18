// The arithmetic of the photo viewer's gestures. Each function also runs on the UI thread, inside
// the gesture callbacks, so each is a worklet and reads nothing outside its arguments.

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;
/** How far down, in points, a photo is dragged before letting go closes the viewer. */
export const DISMISS_DISTANCE = 120;
/** A downward flick this fast, in points per second, closes it from any distance. */
export const DISMISS_VELOCITY = 900;

export function clampScale(scale: number): number {
  "worklet";
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
}

/** A translation kept within what the zoom pushed past the frame's edge, so the photo never leaves the screen. */
export function clampTranslation(translation: number, scale: number, frame: number): number {
  "worklet";
  const limit = Math.max(0, (frame * (scale - 1)) / 2);
  return Math.min(Math.max(translation, -limit), limit);
}

/**
 * The translation that keeps the point under the fingers still while the scale changes. `focal`
 * is measured from the frame's center.
 */
export function translationAbout(focal: number, translation: number, from: number, to: number): number {
  "worklet";
  return focal - ((focal - translation) * to) / from;
}

/** A double tap zooms in on a photo at rest and puts a zoomed one back. */
export function doubleTapScale(scale: number): number {
  "worklet";
  return scale > MIN_SCALE ? MIN_SCALE : DOUBLE_TAP_SCALE;
}

export function shouldDismiss(translationY: number, velocityY: number): boolean {
  "worklet";
  if (translationY <= 0) return false;
  return translationY > DISMISS_DISTANCE || velocityY > DISMISS_VELOCITY;
}

/** The backdrop fades as the photo is dragged away, and never past half so the photo stays readable. */
export function dragOpacity(translationY: number): number {
  "worklet";
  return 1 - Math.min(Math.abs(translationY) / (DISMISS_DISTANCE * 4), 0.5);
}
