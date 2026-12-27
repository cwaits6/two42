import { describe, expect, it } from "vitest";
import { coverChange, coverDraftOf, coverOf, startingShape, type Cover, type CoverDraft } from "./coverPhoto";

describe("startingShape", () => {
  it.each([
    ["a landscape phone photo", 4032, 3024, "wide"],
    ["a 16 by 9 picture", 1920, 1080, "wide"],
    ["a panorama", 9000, 1000, "wide"],
    ["an upright phone photo", 3024, 4032, "card"],
    ["an invitation card", 1500, 2100, "card"],
    ["a tall screenshot", 1170, 2532, "card"],
    ["a square", 1000, 1000, "card"],
  ])("starts %s on the closer shape", (_name, width, height, shape) => {
    expect(startingShape(width, height)).toBe(shape);
  });
});

const STORED: Cover = { url: "u", shape: "card", description: "An oak" };

describe("coverOf", () => {
  it("is null without a photo, and for a date's own row", () => {
    expect(coverOf(null)).toBeNull();
    expect(coverOf({ cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null })).toBeNull();
  });

  it("holds the shape and the description", () => {
    expect(coverOf({ cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An oak" })).toEqual(STORED);
  });
});

describe("coverChange", () => {
  const draft = (over: Partial<CoverDraft<string>> = {}) => ({ ...coverDraftOf<string>(STORED), ...over });

  it("changes nothing on an untouched form", () => {
    expect(coverChange(draft(), STORED)).toEqual({ kind: "none" });
    expect(coverChange(draft({ description: " An oak " }), STORED)).toEqual({ kind: "none" });
    expect(coverChange(coverDraftOf(null), null)).toEqual({ kind: "none" });
  });

  it("changes or clears the words alone", () => {
    expect(coverChange(draft({ description: "An elm" }), STORED)).toEqual({ kind: "description", description: "An elm" });
    expect(coverChange(draft({ description: " " }), STORED)).toEqual({ kind: "description", description: null });
  });

  it("carries the kept words with a new photo", () => {
    expect(coverChange(draft({ photo: { picked: "file", shape: "wide" } }), STORED)).toEqual({
      kind: "photo",
      picked: "file",
      shape: "wide",
      description: "An oak",
    });
  });

  it("removes a stored photo, and forgets one never saved", () => {
    expect(coverChange(draft({ photo: "none", description: "" }), STORED)).toEqual({ kind: "remove" });
    expect(coverChange(draft({ photo: "none", description: "" }), null)).toEqual({ kind: "none" });
  });
});
