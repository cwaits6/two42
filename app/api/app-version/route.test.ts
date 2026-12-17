import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/appVersion/minimum", () => ({
  minimumAppVersions: () => ({ ios: "0.41.0", android: "0.40.0" }),
}));

import { GET } from "./route";

describe("GET /api/app-version", () => {
  it("returns the minimum for each platform", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ minimum: { ios: "0.41.0", android: "0.40.0" } });
  });

  it("is never cached", () => {
    expect(GET().headers.get("cache-control")).toBe("no-store");
  });

  it("reads no database, session or request", () => {
    const source = readFileSync("app/api/app-version/route.ts", "utf8");
    expect(source).not.toMatch(/supabase|cookies|headers\(|request/i);
  });
});
