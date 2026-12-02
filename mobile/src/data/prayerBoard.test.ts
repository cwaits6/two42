import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { postPrayerComment, readPrayerBoard, toPrayerBoard } from "./prayerBoard";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));

const client = (token: string | null = "token") =>
  ({
    auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null }, error: null }) },
  }) as unknown as SupabaseClient;

let fetchMock: jest.Mock;
function respond(status: number, body: string, contentType = "application/json") {
  fetchMock = jest.fn(async () => new Response(body, { status, headers: { "Content-Type": contentType } }));
  global.fetch = fetchMock;
}

const wall = {
  requests: [
    {
      id: "r1",
      group_id: "g1",
      body: "Pray for my sister.",
      is_anonymous: false,
      is_answered: false,
      created_at: "2026-12-01T00:00:00Z",
      mine: false,
      first_name: "Ada",
      praying_count: 2,
      audience: "group",
    },
  ],
  comments: {
    r1: [{ id: "c1", request_id: "r1", body: "Praying with you.", only_asker: false, hide_name: true, mine: true, can_delete: true }],
  },
};

describe("readPrayerBoard", () => {
  it("reads the wall from the web app with the member's token, text and comments as sent", async () => {
    respond(200, JSON.stringify(wall));
    const board = await readPrayerBoard(client(), "g1");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/g\/g1\/prayer\/requests$/),
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer token" }) }),
    );
    expect(board.requests[0]).toMatchObject({ body: "Pray for my sister.", first_name: "Ada", praying_count: 2, last_name: null });
    expect(board.comments!.r1[0]).toMatchObject({ body: "Praying with you.", hide_name: true, mine: true, first_name: null });
  });

  it.each([
    ["a followed redirect to the sign-in page", 200, "<!doctype html><title>Sign in</title>", "text/html"],
    ["an answer with no requests", 200, JSON.stringify({ comments: {} }), "application/json"],
    ["an error status", 404, JSON.stringify({ error: "Not found" }), "application/json"],
  ])("fails on %s, never showing an empty wall", async (_, status, body, type) => {
    respond(status, body, type);
    await expect(readPrayerBoard(client(), "g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("fails without a session, and sends nothing", async () => {
    respond(200, JSON.stringify(wall));
    await expect(readPrayerBoard(client(null), "g1")).rejects.toBeInstanceOf(ReadError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails when the network does", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(readPrayerBoard(client(), "g1")).rejects.toBeInstanceOf(ReadError);
  });
});

describe("toPrayerBoard", () => {
  it("reads comments that couldn't load, or are missing, as unavailable rather than none", () => {
    expect(toPrayerBoard({ requests: [], comments: null })).toEqual({ requests: [], comments: null });
    expect(toPrayerBoard({ requests: [] })).toEqual({ requests: [], comments: null });
    expect(toPrayerBoard({ requests: [], comments: {} })).toEqual({ requests: [], comments: {} });
  });
});

describe("postPrayerComment", () => {
  const comment = { body: "Praying", only_asker: true, hide_name: false };
  const post = (token?: string | null) => postPrayerComment(client(token), "g1", "r1", comment);

  it("posts the comment to the request's comments route", async () => {
    respond(200, JSON.stringify({ id: "c1", created_at: "2026-12-01T00:00:00Z" }));
    await expect(post()).resolves.toEqual({ ok: true, id: "c1", created_at: "2026-12-01T00:00:00Z" });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/g\/g1\/prayer\/requests\/r1\/comments$/),
      expect.objectContaining({ method: "POST", body: JSON.stringify(comment) }),
    );
  });

  it.each([
    ["a followed redirect to the sign-in page", 200, "<!doctype html>", "text/html"],
    ["an error status", 400, JSON.stringify({ error: "Invalid request" }), "application/json"],
  ])("refuses %s", async (_, status, body, type) => {
    respond(status, body, type);
    await expect(post()).resolves.toMatchObject({ ok: false });
  });

  it("asks to sign in again without a session", async () => {
    respond(200, "{}");
    await expect(post(null)).resolves.toEqual({ ok: false, message: "Sign in again to post your comment." });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
