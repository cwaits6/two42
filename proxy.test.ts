import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: async () => NextResponse.next(),
}));

async function load(staging: string | undefined) {
  vi.resetModules();
  if (staging === undefined) delete process.env.NEXT_PUBLIC_STAGING;
  else process.env.NEXT_PUBLIC_STAGING = staging;
  return (await import("@/proxy")).proxy;
}

const request = () => new NextRequest("https://two42-staging.vercel.app/");

describe("proxy", () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_STAGING;
  });

  it("asks search engines not to index a staging deployment", async () => {
    const proxy = await load("1");
    expect((await proxy(request())).headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it("sends no X-Robots-Tag anywhere else", async () => {
    for (const value of [undefined, "", "0", "true"]) {
      const proxy = await load(value);
      expect((await proxy(request())).headers.get("X-Robots-Tag"), String(value)).toBeNull();
    }
  });
});
