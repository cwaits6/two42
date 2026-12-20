import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorHash } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";

const ME = "aaaaaaaa-1111-4111-8111-111111111111";
const THEM = "bbbbbbbb-2222-4222-8222-222222222222";
const ORG = "cccccccc-3333-4333-8333-333333333333";
const TARGET = "dddddddd-4444-4444-8444-444444444444";
const REQUEST = "eeeeeeee-5555-4555-8555-555555555555";
const keys = testKeys();

type Row = Record<string, unknown> | null;
let user: { id: string } | null;
let orgId: string | null;
let prayerKeys: typeof keys | null;
/** What the request client reads, by table and id. */
let readable: Record<string, Record<string, Row>>;
/** What the service key reads from prayer_comments, by id. */
let hidden: Record<string, Row>;
let readError: { message: string } | null;
let rpcResult: { data: unknown; error: { code: string; message: string } | null };
const requestRpc = vi.fn();
const serviceRpc = vi.fn();
const filters: [string, string, unknown][] = [];

function table(source: string, rows: (name: string) => Record<string, Row>) {
  return (name: string) => {
    let id: string | undefined;
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push([source, column, value]);
        if (column === "id") id = value as string;
        return chain;
      },
      maybeSingle: async () => ({ data: (id && rows(name)[id]) ?? null, error: readError }),
    };
    return chain;
  };
}

vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => user }));
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => prayerKeys }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      if (name === "app_request_org_id") return { data: orgId, error: null };
      requestRpc(name, args);
      return rpcResult;
    },
    from: table("request", (name) => readable[name] ?? {}),
  }),
  createServiceClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      serviceRpc(name, args);
      return rpcResult;
    },
    from: table("service", () => hidden),
  }),
}));

const { POST } = await import("@/app/api/reports/route");

function report(body: unknown) {
  return POST(
    new Request("http://localhost/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  user = { id: ME };
  orgId = ORG;
  prayerKeys = keys;
  readable = {};
  hidden = {};
  readError = null;
  rpcResult = { data: "report-1", error: null };
  requestRpc.mockReset();
  serviceRpc.mockReset();
  filters.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/reports", () => {
  it("refuses a caller who isn't signed in, or whose church can't be resolved", async () => {
    user = null;
    expect((await report({ kind: "profile", id: THEM })).status).toBe(401);
    user = { id: ME };
    orgId = null;
    expect((await report({ kind: "profile", id: THEM })).status).toBe(401);
    expect(requestRpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: "event", id: THEM }],
    [{ kind: "profile", id: "nope" }],
    [{ kind: "profile", id: THEM, note: 5 }],
    [{ kind: "profile", id: THEM, note: "x".repeat(1001) }],
    [null],
  ])("answers 400 for %j", async (body) => {
    expect((await report(body)).status).toBe(400);
    expect(requestRpc).not.toHaveBeenCalled();
  });

  it("reports a profile or an announcement comment on the request client, with the note trimmed", async () => {
    const response = await report({ kind: "profile", id: THEM, note: "  Not kind  " });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "report-1" });
    expect(requestRpc).toHaveBeenCalledWith("content_report", { _kind: "profile", _target_id: THEM, _note: "Not kind" });

    await report({ kind: "announcement_comment", id: TARGET, note: "" });
    expect(requestRpc).toHaveBeenLastCalledWith("content_report", { _kind: "announcement_comment", _target_id: TARGET });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("refuses the caller's own profile before asking the database", async () => {
    const response = await report({ kind: "profile", id: ME });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "own" });
    expect(requestRpc).not.toHaveBeenCalled();
  });

  it.each([
    ["CR004", 403],
    ["CR005", 400],
    ["CR006", 404],
    ["XX000", 500],
  ])("answers %s from the database with %i", async (code, status) => {
    rpcResult = { data: null, error: { code, message: "no" } };
    expect((await report({ kind: "announcement_comment", id: TARGET })).status).toBe(status);
  });

  it("reports a prayer request the caller can read on the service key, as the caller", async () => {
    readable.prayer_wall = { [TARGET]: { id: TARGET, mine: false, is_anonymous: false, author_hash: null } };
    expect((await report({ kind: "prayer_request", id: TARGET, note: "Hurtful" })).status).toBe(200);
    expect(serviceRpc).toHaveBeenCalledWith("prayer_content_report", {
      _reporter: ME,
      _kind: "prayer_request",
      _target_id: TARGET,
      _note: "Hurtful",
    });
    expect(filters).toContainEqual(["request", "org_id", ORG]);
  });

  it("answers 404 for a prayer request the caller can't read, and reports nothing", async () => {
    expect((await report({ kind: "prayer_request", id: TARGET })).status).toBe(404);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("refuses the caller's own anonymous request, known only by its author hash", async () => {
    readable.prayer_wall = {
      [TARGET]: { id: TARGET, mine: false, is_anonymous: true, author_hash: authorHash(keys, ORG, TARGET, ME) },
    };
    const response = await report({ kind: "prayer_request", id: TARGET });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "own" });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it("reports someone else's anonymous request", async () => {
    readable.prayer_wall = {
      [TARGET]: { id: TARGET, mine: false, is_anonymous: true, author_hash: authorHash(keys, ORG, TARGET, THEM) },
    };
    expect((await report({ kind: "prayer_request", id: TARGET })).status).toBe(200);
    expect(serviceRpc).toHaveBeenCalled();
  });

  it("refuses the caller's own hidden-name comment, and reports another's", async () => {
    readable.prayer_comments = {
      [TARGET]: { id: TARGET, request_id: REQUEST, writer_id: null, writer_hash: authorHash(keys, ORG, TARGET, ME) },
    };
    expect((await report({ kind: "prayer_comment", id: TARGET })).status).toBe(403);
    readable.prayer_comments[TARGET]!.writer_hash = authorHash(keys, ORG, TARGET, THEM);
    expect((await report({ kind: "prayer_comment", id: TARGET })).status).toBe(200);
    expect(serviceRpc).toHaveBeenCalledWith("prayer_content_report", expect.objectContaining({ _kind: "prayer_comment" }));
  });

  it("reports a private comment the database can't judge only when the caller asked the request", async () => {
    hidden = { [TARGET]: { id: TARGET, request_id: REQUEST, writer_id: THEM, writer_hash: null } };
    readable.prayer_wall = {
      [REQUEST]: { id: REQUEST, mine: false, is_anonymous: true, author_hash: authorHash(keys, ORG, REQUEST, THEM) },
    };
    expect((await report({ kind: "prayer_comment", id: TARGET })).status).toBe(404);
    expect(serviceRpc).not.toHaveBeenCalled();

    readable.prayer_wall[REQUEST]!.author_hash = authorHash(keys, ORG, REQUEST, ME);
    expect((await report({ kind: "prayer_comment", id: TARGET })).status).toBe(200);
    expect(filters).toContainEqual(["service", "org_id", ORG]);
    expect(filters).toContainEqual(["service", "only_asker", true]);
  });

  it("answers 503 for a prayer report when the prayer keys aren't set", async () => {
    prayerKeys = null;
    expect((await report({ kind: "prayer_request", id: TARGET })).status).toBe(503);
  });

  it("answers 500 when the read fails", async () => {
    readError = { message: "boom" };
    expect((await report({ kind: "prayer_request", id: TARGET })).status).toBe(500);
    expect(serviceRpc).not.toHaveBeenCalled();
  });
});
