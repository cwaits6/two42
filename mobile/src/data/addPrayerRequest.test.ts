import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseBackend } from "./supabaseBackend";

jest.mock("@/log", () => ({ logError: jest.fn(), logWarn: jest.fn(), logInfo: jest.fn() }));

const client = {
  auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) },
} as unknown as SupabaseClient;

function respond(status: number, body: string, contentType = "application/json") {
  global.fetch = jest.fn(async () => new Response(body, { status, headers: { "Content-Type": contentType } }));
}

const post = () => createSupabaseBackend(client).addPrayerRequest("g1", "Please pray", false);

describe("addPrayerRequest", () => {
  it("succeeds when the web app returns the posted request", async () => {
    respond(200, JSON.stringify({ id: "r1", created_at: "2026-12-01T00:00:00Z" }));
    await expect(post()).resolves.toEqual({ ok: true });
  });

  it("refuses a followed redirect to the sign-in page, which answers 200 with a page", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(post()).resolves.toMatchObject({ ok: false });
  });

  it("refuses a 200 whose body carries no request id", async () => {
    respond(200, JSON.stringify({}));
    await expect(post()).resolves.toMatchObject({ ok: false });
  });

  it("refuses an error status", async () => {
    respond(409, JSON.stringify({ error: "Prayer team is off" }));
    await expect(post()).resolves.toMatchObject({ ok: false });
  });

  it("sends the audience, and never sends a prayer team request anonymously", async () => {
    respond(200, JSON.stringify({ id: "r1", created_at: "2026-12-01T00:00:00Z" }));
    await createSupabaseBackend(client).addPrayerRequest("g1", "Please pray", true, "prayer_team");
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
      body: "Please pray",
      is_anonymous: false,
      share_with: "prayer_team",
    });
  });
});
