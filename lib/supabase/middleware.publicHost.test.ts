import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createServerClient = vi.fn(() => ({
  auth: { getClaims: async () => ({ data: null }) },
  rpc: vi.fn(async () => ({ data: null, error: null })),
  from: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => createServerClient(),
}));

// siteConfig reads the env once at import.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://app.two42.io";
  process.env.NEXT_PUBLIC_LANDING_URL = "https://two42.io";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
});

import { updateSession } from "@/lib/supabase/middleware";

function get(url: string, init?: { method?: string }) {
  const host = new URL(url).host;
  return updateSession(new NextRequest(url, { ...init, headers: { host } }));
}

describe("updateSession — public host and app host", () => {
  it("answers 308 with the same path and query on the app host", async () => {
    const res = await get("https://two42.io/join/abc123?from=email");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://app.two42.io/join/abc123?from=email");
  });

  it("moves sign-in links and calendar feeds", async () => {
    const login = await get("https://two42.io/login?redirect=%2Fdashboard");
    expect(login.headers.get("location")).toBe("https://app.two42.io/login?redirect=%2Fdashboard");
    const feed = await get("https://two42.io/api/calendar/feed.ics?token=t");
    expect(feed.status).toBe(308);
    expect(feed.headers.get("location")).toBe("https://app.two42.io/api/calendar/feed.ics?token=t");
  });

  it("keeps the method for a POST", async () => {
    const res = await get("https://two42.io/api/auth/signout", { method: "POST" });
    expect(res.status).toBe(308);
  });

  it("serves the landing page, Privacy and Terms on the public host", async () => {
    for (const path of ["/", "/privacy", "/terms"]) {
      const res = await get(`https://two42.io${path}`);
      expect(res.status, path).not.toBe(308);
      expect(res.status, path).not.toBe(404);
    }
  });

  it("answers the version check on the public host itself", async () => {
    const res = await get("https://two42.io/api/version");
    expect(res.status).not.toBe(308);
    expect(res.status).not.toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });

  it("serves every path on the app host", async () => {
    const res = await get("https://app.two42.io/join/abc123");
    expect(res.status).not.toBe(308);
    expect(res.status).not.toBe(404);
  });

  it("still 404s an unrelated host", async () => {
    const res = await get("https://evil.example/");
    expect(res.status).toBe(404);
  });
});
