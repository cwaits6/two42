import { createHash } from "crypto";
import { readFileSync } from "fs";
import { join } from "path";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";

import { calendarTokenCurrent, requestCalendarToken } from "./calendarLink";
import type { Viewer } from "./types";

jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm: string, text: string) =>
    jest.requireActual<typeof import("crypto")>("crypto").createHash("sha256").update(text).digest("hex"),
}));

const TOKEN = "3f0c2a52-8a4e-4f0b-9c55-0d6a1a2b3c4d";

const client = (access: string | null = "access") =>
  ({
    auth: { getSession: async () => ({ data: { session: access ? { access_token: access } : null }, error: null }) },
  }) as unknown as SupabaseClient;

let fetchMock: jest.Mock;
function respond(status: number, body: string, contentType = "application/json") {
  fetchMock = jest.fn(async () => new Response(body, { status, headers: { "Content-Type": contentType } }));
  global.fetch = fetchMock;
}

beforeEach(() => jest.mocked(logError).mockClear());

describe("asking for a calendar link", () => {
  it("posts to the web app's token route as the member and returns the token", async () => {
    respond(200, JSON.stringify({ token: TOKEN }));
    await expect(requestCalendarToken(client())).resolves.toEqual({ ok: true, token: TOKEN });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/calendar\/subscription-token$/),
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer access" }) }),
    );
    expect(logError).not.toHaveBeenCalled();
  });

  it.each([
    [401, "Couldn't create your calendar link. Sign in again, then try again."],
    [403, "Couldn't create your calendar link. You don't have permission to do that."],
    [429, "Couldn't create your calendar link. Wait a minute, then try again."],
    [500, "Couldn't create your calendar link. Try again."],
  ])("answers a %i with the web's words", async (status, message) => {
    respond(status, JSON.stringify({ error: "Unauthorized" }));
    await expect(requestCalendarToken(client())).resolves.toEqual({ ok: false, message });
  });

  it("uses the web's own failure lines", () => {
    const copy = readFileSync(join(__dirname, "..", "..", "..", "lib", "errorCopy.ts"), "utf8");
    for (const line of [
      "Sign in again, then try again.",
      "You don't have permission to do that.",
      "Wait a minute, then try again.",
      "Check your connection and try again.",
    ]) {
      expect(copy).toContain(line);
    }
    expect(readFileSync(join(__dirname, "..", "..", "..", "components", "events", "EventsPageClient.tsx"), "utf8")).toContain(
      'failureMessage("create your calendar link"',
    );
  });

  it("fails on a followed redirect to the sign-in page, which answers 200 with no token", async () => {
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    await expect(requestCalendarToken(client())).resolves.toEqual({
      ok: false,
      message: "Couldn't create your calendar link. Try again.",
    });
  });

  it("asks to sign in again without a session, and sends nothing", async () => {
    respond(200, JSON.stringify({ token: TOKEN }));
    await expect(requestCalendarToken(client(null))).resolves.toEqual({
      ok: false,
      message: "Couldn't create your calendar link. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says to check the connection when the network fails", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(requestCalendarToken(client())).resolves.toEqual({
      ok: false,
      message: "Couldn't create your calendar link. Check your connection and try again.",
    });
  });

  it("never logs the token or the member's session", async () => {
    respond(500, JSON.stringify({ token: TOKEN, error: "Failed to create link" }));
    await requestCalendarToken(client());
    expect(logError).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(jest.mocked(logError).mock.calls);
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("access");
  });
});

describe("checking a held calendar link", () => {
  const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as unknown as Viewer;
  const stored = (row: { token_hash: string } | null, error: unknown = null) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: row, error }),
    };
    return { from: () => query } as unknown as SupabaseClient;
  };
  const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

  it("keeps a token whose hash is still the stored one", async () => {
    await expect(calendarTokenCurrent(stored({ token_hash: hashOf(TOKEN) }), viewer, TOKEN)).resolves.toBe(true);
  });

  it("drops a token a newer link has replaced, or one with no stored link", async () => {
    await expect(calendarTokenCurrent(stored({ token_hash: hashOf("newer") }), viewer, TOKEN)).resolves.toBe(false);
    await expect(calendarTokenCurrent(stored(null), viewer, TOKEN)).resolves.toBe(false);
  });

  it("keeps the token when the check can't be read, so a working link is never replaced", async () => {
    await expect(calendarTokenCurrent(stored(null, { code: "57014" }), viewer, TOKEN)).resolves.toBe(true);
  });
});
