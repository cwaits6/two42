// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawCrop } from "./drawCrop";

afterEach(() => vi.restoreAllMocks());

describe("drawCrop", () => {
  it("puts white under the picture, so dark words on a clear background stay readable in a JPEG", async () => {
    const drawn: unknown[][] = [];
    const ctx = {
      fillStyle: "",
      fillRect: (...area: number[]) => drawn.push(["fill", ctx.fillStyle, ...area]),
      drawImage: (_img: unknown, ...area: number[]) => drawn.push(["picture", ...area]),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => done(new Blob(["x"], { type })));

    const file = await drawCrop(new Image(), { sx: 1, sy: 2, width: 50, height: 70 }, { width: 500, height: 700 }, "cover.jpg");

    expect(drawn).toEqual([
      ["fill", "#fff", 0, 0, 500, 700],
      ["picture", 1, 2, 50, 70, 0, 0, 500, 700],
    ]);
    expect([file.name, file.type]).toEqual(["cover.jpg", "image/jpeg"]);
  });
});
