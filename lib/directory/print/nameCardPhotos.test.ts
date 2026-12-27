import { describe, expect, it } from "vitest";
import { nameCardPhotos } from "./nameCardPhotos";
import { PHOTOS_AT_ONCE } from "./contactListPhotos";

const cards = (photos: (string | null)[]) => photos.map((photo) => ({ name: "Ada", initials: "A", photo, groups: [] }));

describe("nameCardPhotos", () => {
  it("loads each link once, and leaves out the ones that fail", async () => {
    const asked: string[] = [];
    const photos = await nameCardPhotos(cards(["a", null, "a", "none", "throws", "b"]), async (link) => {
      asked.push(link);
      if (link === "throws") throw new Error("down");
      return link === "none" ? null : `jpeg:${link}`;
    });
    expect(asked.sort()).toEqual(["a", "b", "none", "throws"]);
    expect(photos).toEqual({ a: "jpeg:a", b: "jpeg:b" });
  });

  it("loads a few at a time", async () => {
    let now = 0;
    let most = 0;
    await nameCardPhotos(cards(Array.from({ length: 40 }, (_, i) => `p${i}`)), async () => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setTimeout(resolve, 0));
      now -= 1;
      return "x";
    });
    expect(most).toBe(PHOTOS_AT_ONCE);
  });
});
