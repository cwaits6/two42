import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

const perOrgRead = () => {
  throw new Error("the link preview must not read anything per-org");
};
vi.mock("@/lib/branding", () => ({ getRequestBranding: perOrgRead }));
vi.mock("@/lib/supabase/server", () => ({ createClient: perOrgRead, createServiceClient: perOrgRead }));

const { linkPreviewMetadata } = await import("./linkPreview");
const { siteConfig } = await import("./config");

const appDir = fileURLToPath(new URL("../app", import.meta.url));

describe("linkPreviewMetadata", () => {
  it("resolves image URLs against the canonical host", () => {
    expect(new URL(String(linkPreviewMetadata().metadataBase)).origin).toBe(new URL(siteConfig.url).origin);
  });

  it("describes two42 as a website with a large image card", () => {
    const { openGraph, twitter } = linkPreviewMetadata();
    expect(openGraph).toMatchObject({ siteName: "two42", type: "website", title: "two42" });
    expect(twitter).toMatchObject({ card: "summary_large_image", title: "two42" });
  });

  it("names two42 and no congregation, without a per-org read", () => {
    const { openGraph, twitter } = linkPreviewMetadata();
    const texts = [openGraph?.title, openGraph?.description, twitter?.title, twitter?.description].map(String);
    expect(texts[1]).toMatch(/groups/);
    expect(texts[3]).toBe(texts[1]);
    for (const text of texts) {
      expect(text).not.toMatch(/\bfaith\b|congregation|\bour church\b|first redeemer|body of christ/i);
    }
  });

  it("keeps two42's own text when the app name and description are configured", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_APP_NAME", "Hillside Church");
    vi.stubEnv("NEXT_PUBLIC_APP_DESCRIPTION", "Hillside Church members");
    try {
      const { linkPreviewMetadata: configured } = await import("./linkPreview");
      const { openGraph, twitter } = configured();
      const texts = [openGraph?.siteName, openGraph?.title, openGraph?.description, twitter?.title, twitter?.description];
      for (const text of texts) expect(String(text)).not.toMatch(/Hillside/);
      expect(openGraph).toMatchObject({ siteName: "two42", title: "two42" });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("leaves the images to the files, so no page-level URL can replace them", () => {
    const { openGraph, twitter } = linkPreviewMetadata();
    expect(openGraph).not.toHaveProperty("images");
    expect(twitter).not.toHaveProperty("images");
  });
});

describe("link preview image", () => {
  const files = ["opengraph-image.png", "twitter-image.png"].map((name) => join(appDir, name));

  it("is one 1200×630 PNG under both names", async () => {
    const [openGraph, twitter] = files.map((file) => readFileSync(file));
    expect(openGraph.equals(twitter)).toBe(true);
    const meta = await sharp(openGraph).metadata();
    expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({
      format: "png",
      width: 1200,
      height: 630,
    });
  });

  it("keeps the wordmark inside the centered square on Warm Paper", async () => {
    const { data, info } = await sharp(files[0]).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const isPaper = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return data[i] === 0xf4 && data[i + 1] === 0xee && data[i + 2] === 0xe2;
    };
    let [minX, maxX, minY, maxY] = [info.width, -1, info.height, -1];
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (isPaper(x, y)) continue;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    const squareLeft = (info.width - info.height) / 2;
    expect(maxX).toBeGreaterThan(minX);
    expect(minX).toBeGreaterThanOrEqual(squareLeft + 40);
    expect(maxX).toBeLessThanOrEqual(squareLeft + info.height - 40);
    expect(minY).toBeGreaterThanOrEqual(200);
    expect(maxY).toBeLessThanOrEqual(info.height - 200);
  });
});

describe("routes under app/", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]
    );
  const all = walk(appDir).map((file) => file.slice(appDir.length + 1));

  it("add no preview image below the root", () => {
    const nested = all.filter((file) => /(^|\/)(opengraph|twitter)-image\./.test(file) && file.includes("/"));
    expect(nested).toEqual([]);
  });

  it("set no preview metadata of their own", () => {
    const overriding = all
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .filter((file) => /\bopenGraph\b|\btwitter\s*:/.test(readFileSync(join(appDir, file), "utf8")));
    expect(overriding).toEqual([]);
  });
});
