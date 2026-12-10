// Pins the anonymous route that stops serving emails: only a POST writes,
// the write is one person's one switch under both ids the token carries,
// every link that does not work gets the same answer, and the token is
// never logged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    throw new Error("the route has no session to read");
  },
  createServiceClient: () => createServiceClient(),
}));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { GET, POST } = await import("@/app/api/serving/unsubscribe/route");
const { createUnsubscribeToken } = await import("@/supabase/functions/_shared/serving-unsubscribe");
const { createServingToken } = await import("@/lib/serving/links");

const SECRET = "test-secret";
const later = () => Math.floor(Date.now() / 1000) + 3600;

interface Write {
  table: string;
  values: unknown;
  filters: [string, unknown][];
  returning: string;
}

let writes: Write[] = [];

function serviceClient(result: { data: unknown; error: unknown }) {
  return {
    from: (table: string) => ({
      update: (values: unknown) => {
        const write: Write = { table, values, filters: [], returning: "" };
        const chain = {
          eq: (column: string, value: unknown) => (write.filters.push([column, value]), chain),
          select: async (columns: string) => {
            write.returning = columns;
            writes.push(write);
            return result;
          },
        };
        return chain;
      },
    }),
  };
}

const urlFor = (token: string | null) =>
  `https://two42.io/api/serving/unsubscribe${token === null ? "" : `?token=${encodeURIComponent(token)}`}`;

function post(token: string | null, init: RequestInit = {}) {
  return POST(new Request(urlFor(token), { method: "POST", ...init }));
}

const validToken = () => createUnsubscribeToken({ profileId: "profile-1", orgId: "org-1" }, SECRET, later());

function expectTokenNotLogged(token: string) {
  expect(JSON.stringify(logError.mock.calls)).not.toContain(token);
  expect(JSON.stringify(logError.mock.calls)).not.toContain(token.split(".")[0]);
}

beforeEach(() => {
  writes = [];
  logError.mockClear();
  vi.stubEnv("SERVING_LINK_SECRET", SECRET);
  createServiceClient.mockReset().mockResolvedValue(serviceClient({ data: [{ id: "profile-1" }], error: null }));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/serving/unsubscribe", () => {
  it("turns off that person's serving emails for a mail app's one-click post, with no sign-in", async () => {
    const res = await post(await validToken(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });

    expect(res.status).toBe(200);
    expect(writes).toEqual([
      {
        table: "profiles",
        values: { email_announcements: false },
        filters: [
          ["id", "profile-1"],
          ["org_id", "org-1"],
        ],
        returning: "id",
      },
    ]);
  });

  it("does the same for the page's button, which sends no body", async () => {
    expect((await post(await validToken())).status).toBe(200);
    expect(writes).toHaveLength(1);
  });

  it("never reads a token from the body", async () => {
    const res = await post(null, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: await validToken() }),
    });
    expect(res.status).toBe(400);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("answers every link that does not work the same way, and touches nothing", async () => {
    const valid = await validToken();
    const [body, signature] = valid.split(".");
    const renamed = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString("utf8")), p: "profile-2" }),
    ).toString("base64url");
    const broken: (string | null)[] = [
      null,
      "",
      "garbage",
      `${body}.${signature.slice(0, -1)}${signature.at(-1) === "A" ? "B" : "A"}`,
      `${renamed}.${signature}`,
      await createUnsubscribeToken({ profileId: "profile-1", orgId: "org-1" }, "other-secret", later()),
      await createUnsubscribeToken({ profileId: "profile-1", orgId: "org-1" }, SECRET, Math.floor(Date.now() / 1000) - 1),
      createServingToken({ a: "cancel", g: "team-1", d: "2026-12-13", p: "profile-1" }),
    ];

    for (const token of broken) {
      const res = await post(token);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "This link no longer works" });
    }
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(logError).not.toHaveBeenCalled();
  });

  it("gives the same answer when no row matches, as when the token names an org the person is not in", async () => {
    createServiceClient.mockResolvedValue(serviceClient({ data: [], error: null }));
    const res = await post(await createUnsubscribeToken({ profileId: "profile-1", orgId: "org-2" }, SECRET, later()));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "This link no longer works" });
    expect(writes[0].filters).toEqual([
      ["id", "profile-1"],
      ["org_id", "org-2"],
    ]);
  });

  it("answers 500 and logs the ids, never the token, when the write fails", async () => {
    createServiceClient.mockResolvedValue(serviceClient({ data: null, error: { code: "57014", message: "timeout" } }));
    const token = await validToken();
    const res = await post(token);

    expect(res.status).toBe(500);
    expect(logError).toHaveBeenCalledWith("Serving unsubscribe failed", expect.anything(), {
      route: "/api/serving/unsubscribe",
      ids: { profile: "profile-1", org: "org-1" },
    });
    expectTokenNotLogged(token);
  });

  it("answers 500 without the token in the log when there is no service client", async () => {
    createServiceClient.mockRejectedValue(new Error("no service key"));
    const token = await validToken();

    expect((await post(token)).status).toBe(500);
    expectTokenNotLogged(token);
  });
});

describe("GET /api/serving/unsubscribe", () => {
  it("sends a mail app that opens the address to the page, and writes nothing", async () => {
    const token = await validToken();
    const res = GET(new Request(urlFor(token)));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://two42.io/serving/go?token=${encodeURIComponent(token)}`);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
});
