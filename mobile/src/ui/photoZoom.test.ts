import {
  DISMISS_DISTANCE,
  DISMISS_VELOCITY,
  DOUBLE_TAP_SCALE,
  MAX_SCALE,
  clampScale,
  clampTranslation,
  doubleTapScale,
  dragOpacity,
  shouldDismiss,
  translationAbout,
} from "./photoZoom";

describe("photo zoom", () => {
  it("keeps the scale between the photo at rest and the most it zooms", () => {
    expect(clampScale(0.4)).toBe(1);
    expect(clampScale(2)).toBe(2);
    expect(clampScale(9)).toBe(MAX_SCALE);
  });

  it("holds a photo at rest in place and lets a zoomed one move only as far as its edge", () => {
    expect(clampTranslation(80, 1, 400)).toBe(0);
    expect(clampTranslation(80, 2, 400)).toBe(80);
    expect(clampTranslation(500, 2, 400)).toBe(200);
    expect(clampTranslation(-500, 2, 400)).toBe(-200);
  });

  it("keeps the point under the fingers still while the scale changes", () => {
    // A point 100 right of center on a photo at rest stays there at twice the size.
    const moved = translationAbout(100, 0, 1, 2);
    expect(moved).toBe(-100);
    expect(moved + 2 * 100).toBe(100);
    expect(translationAbout(0, 0, 1, 3)).toBe(0);
    expect(translationAbout(100, -100, 2, 1)).toBe(0);
  });

  it("zooms in on a double tap at rest and back out when zoomed", () => {
    expect(doubleTapScale(1)).toBe(DOUBLE_TAP_SCALE);
    expect(doubleTapScale(DOUBLE_TAP_SCALE)).toBe(1);
    expect(doubleTapScale(1.3)).toBe(1);
  });

  it("closes on a long drag down or a quick flick down, and never on a drag up", () => {
    expect(shouldDismiss(DISMISS_DISTANCE + 1, 0)).toBe(true);
    expect(shouldDismiss(20, DISMISS_VELOCITY + 1)).toBe(true);
    expect(shouldDismiss(20, 100)).toBe(false);
    expect(shouldDismiss(-DISMISS_DISTANCE * 2, -DISMISS_VELOCITY * 2)).toBe(false);
  });

  it("fades the backdrop with the drag, down to half", () => {
    expect(dragOpacity(0)).toBe(1);
    expect(dragOpacity(DISMISS_DISTANCE)).toBe(0.75);
    expect(dragOpacity(-DISMISS_DISTANCE)).toBe(0.75);
    expect(dragOpacity(10_000)).toBe(0.5);
  });
});
