import { describe, expect, it } from "vitest";
import { INITIAL_CROP, clampToFrame, coverScale, outputSize, sourceArea, zoomInFrame } from "./photoCrop";

const WIDE = { width: 288, height: 162 };
const CARD = { width: 240, height: 336 };

describe("photoCrop", () => {
  it("starts with the picture just covering the frame, whichever side is the tight one", () => {
    expect(coverScale(WIDE, 4000, 3000, 1)).toBeCloseTo(288 / 4000);
    expect(coverScale(CARD, 4000, 3000, 1)).toBeCloseTo(336 / 3000);
  });

  it("saves the frame's proportions at any zoom and position", () => {
    for (const frame of [WIDE, CARD]) {
      const crop = clampToFrame(frame, { zoom: 2.3, x: 40, y: -25 }, 4000, 3000);
      const area = sourceArea(frame, 4000, 3000, crop);
      expect(area.width / area.height).toBeCloseTo(frame.width / frame.height);
      const size = outputSize(area, 1200);
      expect(Math.max(size.width, size.height)).toBe(1200);
      expect(size.width / size.height).toBeCloseTo(frame.width / frame.height, 2);
    }
  });

  it("never shows past the picture's edge", () => {
    const crop = clampToFrame(CARD, { zoom: 1, x: 9999, y: 9999 }, 4000, 3000);
    const area = sourceArea(CARD, 4000, 3000, crop);
    expect(area.sx).toBeCloseTo(0);
    expect(area.sy).toBeCloseTo(0);
    expect(area.sx + area.width).toBeLessThanOrEqual(4000);
    expect(area.sy + area.height).toBeCloseTo(3000);
  });

  it("keeps the point in the middle still while zooming", () => {
    const from = clampToFrame(WIDE, { zoom: 2, x: 30, y: 10 }, 4000, 3000);
    const to = zoomInFrame(WIDE, from, 3, 4000, 3000);
    const middle = (crop: typeof from) => {
      const { sx, sy, width, height } = sourceArea(WIDE, 4000, 3000, crop);
      return [sx + width / 2, sy + height / 2];
    };
    expect(middle(to)[0]).toBeCloseTo(middle(from)[0]);
    expect(middle(to)[1]).toBeCloseTo(middle(from)[1]);
  });

  it("does not enlarge a picture smaller than the saved size", () => {
    expect(outputSize(sourceArea(WIDE, 320, 180, INITIAL_CROP), 1200)).toEqual({ width: 320, height: 180 });
  });
});
