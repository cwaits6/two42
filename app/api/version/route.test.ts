import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/versionId", () => ({ getVersionId: () => "build-b" }));
vi.mock("@/lib/version", () => ({ APP_VERSION: "1.2.3" }));

import { GET } from "./route";

describe("GET /api/version", () => {
  it("returns only the id and the version", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "build-b", version: "1.2.3" });
  });

  it("is never cached", () => {
    expect(GET().headers.get("cache-control")).toBe("no-store");
  });

  it("reads no database, session or request", () => {
    const source = readFileSync("app/api/version/route.ts", "utf8");
    expect(source).not.toMatch(/supabase|cookies|headers\(|request/i);
  });
});
