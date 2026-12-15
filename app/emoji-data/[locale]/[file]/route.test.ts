import { describe, expect, it } from "vitest";
import { GET } from "./route";

const get = (locale: string, file: string, headers?: Record<string, string>) =>
  GET(new Request(`https://two42.test/emoji-data/${locale}/${file}`, { headers }), {
    params: Promise.resolve({ locale, file }),
  });

describe("GET /emoji-data/[locale]/[file]", () => {
  it.each(["data.json", "messages.json"])("serves %s for English with a tag to check it against", async (file) => {
    const response = await get("en", file);
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]{32}"$/);
    expect(JSON.stringify(await response.json()).length).toBeGreaterThan(1000);
  });

  it("answers 304 to a copy that is still current", async () => {
    const etag = (await get("en", "data.json")).headers.get("etag")!;
    expect((await get("en", "data.json", { "if-none-match": etag })).status).toBe(304);
  });

  it.each([
    ["a list that holds it", (etag: string) => `"stale", ${etag}`],
    ["a weak copy of it", (etag: string) => `W/${etag}`],
    ["any copy", () => "*"],
  ])("answers 304 to %s", async (_name, header) => {
    const etag = (await get("en", "data.json")).headers.get("etag")!;
    expect((await get("en", "data.json", { "if-none-match": header(etag) })).status).toBe(304);
  });

  it("sends the file again when the tag is another one", async () => {
    expect((await get("en", "data.json", { "if-none-match": '"stale", "older"' })).status).toBe(200);
  });

  it.each([["fr", "data.json"], ["en", "compact.json"], ["en", "constructor"]])("has nothing at %s/%s", async (locale, file) => {
    expect((await get(locale, file)).status).toBe(404);
  });
});
