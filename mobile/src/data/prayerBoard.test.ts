import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import {
  deletePrayerComment,
  deletePrayerRequest,
  postPrayerComment,
  readPrayerBoard,
  readPrayerTeam,
  setPrayerAnswered,
  toPrayerBoard,
} from "./prayerBoard";
import type { Viewer } from "./types";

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

  it.each([
    [403, true],
    [404, true],
    [500, false],
  ])("says whether the server refused it: status %s", async (status, refused) => {
    respond(status, JSON.stringify({ error: "No" }));
    await expect(readPrayerBoard(client(), "g1")).rejects.toMatchObject({ refused });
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

describe("prayer request and comment writes", () => {
  it("marks a request answered through the request's route, sending only the answered flag", async () => {
    respond(200, JSON.stringify({ ok: true }));
    await expect(setPrayerAnswered(client(), "g1", "r1", true)).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/g\/g1\/prayer\/requests\/r1$/),
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ is_answered: true }),
        headers: expect.objectContaining({ Authorization: "Bearer token" }),
      }),
    );
  });

  it("deletes a request, and a comment, through their routes", async () => {
    respond(200, JSON.stringify({ ok: true }));
    await expect(deletePrayerRequest(client(), "g1", "r1")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/g\/g1\/prayer\/requests\/r1$/),
      expect.objectContaining({ method: "DELETE" }),
    );
    respond(200, JSON.stringify({ ok: true }));
    await expect(deletePrayerComment(client(), "g1", "r1", "c1")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/g\/g1\/prayer\/requests\/r1\/comments\/c1$/),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it.each([
    ["a followed redirect to the sign-in page", 200, "<!doctype html>", "text/html", "Couldn't delete the request. Try again."],
    ["a request the viewer may not delete", 404, JSON.stringify({ error: "Not found" }), "application/json", "Couldn't delete the request. Try again."],
    ["a signed-out answer", 401, JSON.stringify({ error: "Unauthorized" }), "application/json", "Couldn't delete the request. Sign in again, then try again."],
  ])("refuses %s with the web's message", async (_, status, body, type, message) => {
    respond(status, body, type);
    await expect(deletePrayerRequest(client(), "g1", "r1")).resolves.toEqual({ ok: false, message });
  });

  it("says when the network failed", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    });
    await expect(setPrayerAnswered(client(), "g1", "r1", false)).resolves.toEqual({
      ok: false,
      message: "Couldn't save that. Check your connection and try again.",
    });
  });

  it("asks to sign in again without a session, and sends nothing", async () => {
    respond(200, JSON.stringify({ ok: true }));
    await expect(deletePrayerComment(client(null), "g1", "r1", "c1")).resolves.toEqual({
      ok: false,
      message: "Couldn't delete the comment. Sign in again, then try again.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("readPrayerTeam", () => {
  const viewer = { orgId: "o1" } as Viewer;
  type Answer = { data: unknown; error: unknown };

  function tables(settings: Answer, team: Answer = { data: null, error: null }) {
    const filters: Record<string, [string, unknown][]> = {};
    const from = jest.fn((table: string) => {
      filters[table] = [];
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters[table].push([column, value]);
          return query;
        },
        maybeSingle: async () => (table === "group_settings" ? settings : team),
      };
      return query;
    });
    return { client: { from } as unknown as SupabaseClient, filters };
  }

  it("reads the team the group's settings name, both reads scoped to the viewer's church", async () => {
    const { client: db, filters } = tables(
      { data: { prayer_team_id: "t1" }, error: null },
      { data: { id: "t1", name: "Prayer Team" }, error: null },
    );
    await expect(readPrayerTeam(db, viewer, "g1")).resolves.toEqual({ id: "t1", name: "Prayer Team" });
    expect(filters.group_settings).toEqual([
      ["org_id", "o1"],
      ["group_id", "g1"],
    ]);
    expect(filters.teams).toEqual([
      ["org_id", "o1"],
      ["id", "t1"],
    ]);
  });

  it("reads no team as off", async () => {
    await expect(readPrayerTeam(tables({ data: { prayer_team_id: null }, error: null }).client, viewer, "g1")).resolves.toBeNull();
    await expect(readPrayerTeam(tables({ data: null, error: null }).client, viewer, "g1")).resolves.toBeNull();
  });

  it("fails rather than reading an error as off", async () => {
    await expect(readPrayerTeam(tables({ data: null, error: { code: "500" } }).client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
    const teamFailed = tables({ data: { prayer_team_id: "t1" }, error: null }, { data: null, error: { code: "500" } });
    await expect(readPrayerTeam(teamFailed.client, viewer, "g1")).rejects.toBeInstanceOf(ReadError);
  });

  it("names a hidden author and writer from what the web app sent, and leaves an anonymous one unnamed", () => {
    const [request] = wall.requests;
    const [comment] = wall.comments.r1;
    const name = { first_name: "Ruth", last_name: "Fixtureton", preferred_name: null, suffix: null };
    const board = toPrayerBoard({
      requests: [
        { ...request, first_name: null, hidden_author: { ...name, avatar_url: "signed" } },
        { ...request, id: "r2", first_name: null, is_anonymous: true, hidden_author: null },
      ],
      comments: {
        r1: [
          { ...comment, hide_name: false, hidden_writer: name },
          { ...comment, id: "c2", hidden_writer: null },
        ],
      },
    })!;
    expect(board.requests[0]).toMatchObject({ ...name, avatar_url: "signed" });
    expect(board.requests[1]).toMatchObject({ first_name: null, last_name: null });
    expect(board.comments!.r1[0]).toMatchObject(name);
    expect(board.comments!.r1[1]).toMatchObject({ first_name: null, last_name: null });
  });
});
