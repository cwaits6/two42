import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type MockClientConfig = {
  global?: { headers?: Record<string, string> };
  cookies: {
    setAll: (
      cookies: {
        name: string;
        value: string;
        options?: Record<string, unknown>;
      }[]
    ) => void;
  };
};

const getClaims = vi.fn<
  () => Promise<{ data: { claims: { sub: string } } | null }>
>(async () => ({ data: null }));
const createServerClient = vi.fn<
  (url: string, key: string, config: MockClientConfig) => unknown
>(() => ({
  auth: { getClaims },
  rpc: vi.fn(async () => ({ data: null, error: null })),
  from: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  // Deferred call (not a direct reference) so the hoisted factory never
  // touches the const above before it initializes.
  createServerClient: (url: string, key: string, config: MockClientConfig) =>
    createServerClient(url, key, config),
}));

// siteConfig reads the env once at import, so the canonical host has to be
// in place before the middleware module loads.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://two42.io";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
});

// vi.mock is hoisted, so this import sees the mocks above.
import { updateSession } from "@/lib/supabase/middleware";
import { lessonEmbedUrl, lessonThumbnail } from "@/lib/lessons";

describe("updateSession — expected host", () => {
  beforeEach(() => {
    createServerClient.mockClear();
  });

  it("serves the canonical host", async () => {
    const req = new NextRequest("https://two42.io/", {
      headers: { host: "two42.io" },
    });
    const res = await updateSession(req);
    expect(res.status).not.toBe(404);
  });

  it("serves the canonical host regardless of case, port, or a trailing dot", async () => {
    const req = new NextRequest("https://two42.io/", {
      headers: { host: "Two42.IO.:443" },
    });
    const res = await updateSession(req);
    expect(res.status).not.toBe(404);
  });

  it("serves localhost", async () => {
    const req = new NextRequest("http://localhost:3000/", {
      headers: { host: "localhost:3000" },
    });
    const res = await updateSession(req);
    expect(res.status).not.toBe(404);
  });

  it("404s on an org subdomain of the canonical host", async () => {
    const req = new NextRequest("https://grace.two42.io/", {
      headers: { host: "grace.two42.io" },
    });
    const res = await updateSession(req);
    expect(res.status).toBe(404);
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("404s on an unrelated host", async () => {
    const req = new NextRequest("https://some-random-domain.example/", {
      headers: { host: "some-random-domain.example" },
    });
    const res = await updateSession(req);
    expect(res.status).toBe(404);
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("sends no x-two42-org header, whatever the client sent", async () => {
    const req = new NextRequest("https://two42.io/", {
      headers: {
        host: "two42.io",
        "x-two42-org": "attacker-org",
      },
    });
    await updateSession(req);
    const config = createServerClient.mock.calls[0][2];
    expect(config.global?.headers?.["x-two42-org"]).toBeUndefined();
  });
});

describe("legacy group routes and the group cookie", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const Z = "99999999-9999-4999-8999-999999999999";

  type Row = Record<string, unknown>;
  type TableResult = { data: Row | Row[] | null; error: unknown };

  // Every builder method returns the chain; awaiting it yields the result.
  function chain(result: TableResult) {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "order", "single", "maybeSingle"]) {
      c[m] = () => c;
    }
    c.then = (resolve: (v: TableResult) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject);
    return c;
  }

  const from = vi.fn<(table: string) => unknown>();

  function signedIn(opts: {
    profile?: Row | null;
    memberships?: Row[];
  }) {
    getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } } });
    const profile =
      opts.profile === undefined
        ? { role: "member", org_id: "org-1", setup_completed: true }
        : opts.profile;
    from.mockImplementation((table: string) => {
      if (table === "profiles") return chain({ data: profile, error: null });
      if (table === "group_members") return chain({ data: opts.memberships ?? [], error: null });
      // The membership loader reads each group's calendar for its color.
      if (table === "event_calendars") return chain({ data: [], error: null });
      throw new Error(`unexpected table ${table}`);
    });
  }

  const membershipRows = [
    { group_id: A, role: "leader", groups: { name: "Grace" } },
    { group_id: B, role: "member", groups: { name: "Hope" } },
  ];

  function get(path: string, cookie?: string) {
    return new NextRequest(`https://two42.io${path}`, {
      headers: { host: "two42.io", ...(cookie ? { cookie } : {}) },
    });
  }

  function location(res: Response) {
    const value = res.headers.get("location");
    if (!value) return null;
    const url = new URL(value);
    return url.pathname + url.search;
  }

  beforeEach(() => {
    from.mockReset();
    getClaims.mockReset();
    getClaims.mockResolvedValue({ data: null });
    createServerClient.mockImplementation(() => ({
      auth: { getClaims },
      rpc: vi.fn(async () => ({ data: null, error: null })),
      from,
    }));
  });

  it("redirects a legacy section under the cookie's group, query string preserved", async () => {
    signedIn({ memberships: membershipRows });
    const res = await updateSession(get("/announcements?tab=x", `two42-group=${B}`));
    expect(res.status).toBe(307);
    expect(location(res)).toBe(`/g/${B}/announcements?tab=x`);
  });

  it("sends bare /events to /calendar with the query string and no membership query", async () => {
    signedIn({ memberships: membershipRows });
    const res = await updateSession(get("/events?view=month"));
    expect(location(res)).toBe("/calendar?view=month");
    expect(from).not.toHaveBeenCalledWith("group_members");
  });

  it("ignores a stale cookie and falls back to the first membership", async () => {
    signedIn({ memberships: membershipRows });
    const res = await updateSession(get("/lectures/abc", `two42-group=${Z}`));
    expect(location(res)).toBe(`/g/${A}/lectures/abc`);
  });

  it("sends a member of no group to Home", async () => {
    signedIn({ memberships: [] });
    const res = await updateSession(get("/prayer"));
    expect(location(res)).toBe("/dashboard");
  });

  it("leaves /serving/go alone for signed-in and anonymous visitors", async () => {
    signedIn({ memberships: membershipRows });
    expect(location(await updateSession(get("/serving/go?token=x")))).toBeNull();

    getClaims.mockResolvedValue({ data: null });
    expect(location(await updateSession(get("/serving/go?token=x")))).toBeNull();
  });

  it("requires login for legacy and group paths but not for a public path starting with g or a join link", async () => {
    expect(location(await updateSession(get("/announcements")))).toBe(
      "/login?redirect=%2Fannouncements"
    );
    expect(location(await updateSession(get(`/g/${A}/dashboard`)))).toBe(
      `/login?redirect=%2Fg%2F${A}%2Fdashboard`
    );
    expect(location(await updateSession(get("/calendar")))).toBe("/login?redirect=%2Fcalendar");
    expect(location(await updateSession(get("/add-passkey")))).toBe("/login?redirect=%2Fadd-passkey");
    expect(location(await updateSession(get(`/join/${Z}`)))).toBeNull();
    expect(location(await updateSession(get("/give-thanks")))).toBeNull();
  });

  it("brings a signed-out visitor back to the date and answer their link named", async () => {
    getClaims.mockResolvedValue({ data: null });
    const path = `/g/${A}/calendar/e1?occurrence=2031-11-02T15%3A00%3A00.000Z&reply=maybe`;
    const login = new URL(location(await updateSession(get(path)))!, "http://localhost");
    expect(login.pathname).toBe("/login");
    expect([...login.searchParams.keys()]).toEqual(["redirect"]);
    expect(login.searchParams.get("redirect")).toBe(path);
    expect(location(await updateSession(get("/calendar?_rsc=1a2b")))).toBe("/login?redirect=%2Fcalendar");
  });

  it("lets a signed-out tab ask which version is live", async () => {
    getClaims.mockResolvedValue({ data: null });
    const res = await updateSession(get("/api/version"));
    expect(location(res)).toBeNull();
    expect(res.status).toBe(200);
  });

  it("passes a bearer request with no cookies through to the API for the route to check", async () => {
    const req = new NextRequest("https://two42.io/api/profile", {
      headers: { host: "two42.io", authorization: "Bearer token" },
    });
    const res = await updateSession(req);
    expect(location(res)).toBeNull();
    expect(res.status).toBe(200);
    expect(from).not.toHaveBeenCalled();
  });

  it("drops a bearer token on its way to a page, and keeps it for the API and prayer-request routes", async () => {
    const forwarded = async (path: string) => {
      const res = await updateSession(
        new NextRequest(`https://two42.io${path}`, {
          headers: { host: "two42.io", authorization: "Bearer token" },
        })
      );
      return res.headers.get("x-middleware-request-authorization");
    };
    expect(await forwarded("/profile")).toBeNull();
    expect(await forwarded("/settings")).toBeNull();
    expect(await forwarded("/api/profile")).toBe("Bearer token");
    expect(await forwarded(`/g/${A}/prayer/requests`)).toBe("Bearer token");
  });

  it("passes a cookie-less bearer request through to the prayer-request routes", async () => {
    const bearer = (path: string, cookie?: string) =>
      new NextRequest(`https://two42.io${path}`, {
        method: "POST",
        headers: { host: "two42.io", authorization: "Bearer token", ...(cookie ? { cookie } : {}) },
      });
    for (const path of [
      `/g/${A}/prayer/requests`,
      `/g/${A}/prayer/requests/${B}`,
      `/g/${A}/prayer/requests/${B}/comments`,
      `/g/${A}/prayer/requests/${B}/comments/${Z}`,
    ]) {
      const res = await updateSession(bearer(path));
      expect(location(res)).toBeNull();
      expect(res.status).toBe(200);
    }
    // Only the prayer-request routes, and only without auth cookies.
    expect(location(await updateSession(bearer(`/g/${A}/prayer`)))).toBe(
      `/login?redirect=%2Fg%2F${A}%2Fprayer`
    );
    expect(location(await updateSession(bearer(`/g/${A}/dashboard`)))).toBe(
      `/login?redirect=%2Fg%2F${A}%2Fdashboard`
    );
    expect(
      location(await updateSession(bearer(`/g/${A}/prayer/requests`, "sb-x-auth-token=expired")))
    ).toBe(`/login?redirect=%2Fg%2F${A}%2Fprayer%2Frequests`);
    expect(location(await updateSession(get(`/g/${A}/prayer/requests`)))).toBe(
      `/login?redirect=%2Fg%2F${A}%2Fprayer%2Frequests`
    );
  });

  it("sends a signed-in visitor from the sign-in forms to Home", async () => {
    signedIn({ memberships: membershipRows });
    expect(location(await updateSession(get("/login?redirect=%2Fadmin")))).toBe("/dashboard");
    expect(location(await updateSession(get("/forgot-password")))).toBe("/dashboard");
    expect(location(await updateSession(get("/update-password")))).toBeNull();

    getClaims.mockResolvedValue({ data: null });
    expect(location(await updateSession(get("/login")))).toBeNull();
    expect(location(await updateSession(get("/forgot-password")))).toBeNull();
  });

  it.each(["member", "content_editor", "pending"])(
    "sends a stored %s away from /admin to Home",
    async (role) => {
      signedIn({ profile: { role, org_id: "org-1", setup_completed: true } });
      expect(location(await updateSession(get("/admin")))).toBe("/dashboard");
      expect(location(await updateSession(get("/admin/members")))).toBe("/dashboard");
    }
  );

  it("sends a signed-in visitor with no profile away from /admin", async () => {
    signedIn({ profile: null });
    expect(location(await updateSession(get("/admin")))).toBe("/dashboard");
  });

  it("lets an admin through to /admin", async () => {
    signedIn({ profile: { role: "admin", org_id: "org-1", setup_completed: true } });
    expect(location(await updateSession(get("/admin")))).toBeNull();
    expect(location(await updateSession(get("/admin/members")))).toBeNull();
  });

  it.each(["member", "content_editor", "admin"])(
    "sends a stored %s with unfinished setup to profile setup from every member page",
    async (role) => {
      signedIn({ profile: { role, org_id: "org-1", setup_completed: false }, memberships: membershipRows });
      for (const path of ["/", "/dashboard", `/g/${A}/calendar?view=month`, "/directory", "/profile", "/admin", "/prayer", "/settings"]) {
        expect(location(await updateSession(get(path)))).toBe("/profile/setup");
      }
    }
  );

  it("lets a member with unfinished setup open the wizard, the API, sign-in and token pages, the legal pages and files", async () => {
    signedIn({ profile: { role: "member", org_id: "org-1", setup_completed: false } });
    for (const path of [
      "/profile/setup",
      "/add-passkey",
      "/api/profile/resolve-family",
      "/api/version",
      "/update-password",
      "/setup-account",
      `/join/${Z}`,
      `/join/family/${Z}`,
      "/serving/go?token=x",
      "/privacy",
      "/terms",
      "/manifest.webmanifest",
    ]) {
      expect(location(await updateSession(get(path)))).toBeNull();
    }
    expect(from).not.toHaveBeenCalled();
    expect(location(await updateSession(get("/platform")))).toBe("/dashboard");
  });

  it("leaves a pending profile and a finished one where they are", async () => {
    signedIn({ profile: { role: "pending", org_id: "org-1", setup_completed: false } });
    expect(location(await updateSession(get("/dashboard")))).toBeNull();

    signedIn({ profile: { role: "member", org_id: "org-1", setup_completed: true } });
    expect(location(await updateSession(get("/dashboard")))).toBeNull();
    expect(location(await updateSession(get("/directory")))).toBeNull();
  });

  it("writes the host-scoped group cookie on a group page and nowhere else", async () => {
    signedIn({ memberships: membershipRows });
    const res = await updateSession(get(`/g/${A}/calendar`));
    const cookie = res.cookies.get("two42-group");
    expect(cookie?.value).toBe(A);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.path).toBe("/");
    expect(cookie?.domain).toBeUndefined();

    const malformed = await updateSession(get("/g/not-a-uuid/x"));
    expect(malformed.cookies.get("two42-group")).toBeUndefined();
    const orgLevel = await updateSession(get("/calendar"));
    expect(orgLevel.cookies.get("two42-group")).toBeUndefined();
  });
});

describe("cookie scope regression", () => {
  it("never opts into a cross-host cookie Domain in the Supabase client config", () => {
    // Cheap tripwire, not a behavioral guarantee: catches the common case
    // (someone adding a `cookieOptions: {...}` config key directly) before
    // it ships. The behavioral test below is what actually exercises the
    // regression class this describe block is named for — see it for the
    // real observable contract.
    //
    // Session cookies must stay host-scoped: a Domain=<apex> cookie would
    // be sent to every subdomain of the canonical host, none of which this
    // app serves. @supabase/ssr only widens cookie scope through an explicit
    // cookieOptions config, so its absence pins the default host-only
    // behavior.
    for (const rel of ["server.ts", "client.ts", "middleware.ts"]) {
      const src = readFileSync(
        fileURLToPath(new URL(`./${rel}`, import.meta.url)),
        "utf8"
      );
      expect(src).not.toContain("cookieOptions");
    }
  });

  it("sets cookies without a Domain attribute (host-scoped only)", async () => {
    // Behavioral counterpart to the text-based tripwire above: simulates
    // @supabase/ssr invoking the `cookies.setAll` hook the middleware wired
    // up (the way a real session refresh would) and asserts on the actual
    // emitted cookie, not on source text — so this catches a Domain=<apex>
    // regression introduced through any indirection (a spread, a renamed
    // local, a hardcoded option) that the grep above would miss.
    getClaims.mockResolvedValueOnce({ data: null });
    createServerClient.mockImplementationOnce(
      (_url: string, _key: string, config: MockClientConfig) => {
        config.cookies.setAll([
          { name: "sb-access-token", value: "x", options: { path: "/" } },
        ]);
        return {
          auth: { getClaims },
          rpc: vi.fn(async () => ({ data: null, error: null })),
          from: vi.fn(),
        };
      }
    );
    const req = new NextRequest("https://two42.io/", {
      headers: { host: "two42.io" },
    });
    const res = await updateSession(req);
    const setCookie = res.cookies.get("sb-access-token");
    expect(setCookie).toBeDefined();
    expect(setCookie?.domain).toBeUndefined();
  });
});

describe("content security policy", () => {
  // The whole list a production page gets. A new source is a decision: say why in docs/security/page-limits.md.
  const PAGE_POLICY = [
    "default-src 'self'",
    "script-src 'self' 'nonce-N'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://img.youtube.com http://127.0.0.1:54321",
    "font-src 'self' data:",
    "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321",
    "frame-src https://www.youtube-nocookie.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'none'",
    "manifest-src 'self'",
  ];
  const profile = { role: "admin", org_id: "org-1", setup_completed: true };

  async function policy(path: string) {
    const res = await updateSession(new NextRequest(`https://two42.io${path}`, { headers: { host: "two42.io" } }));
    expect(res.headers.get("location")).toBeNull();
    return res.headers
      .get("Content-Security-Policy")!
      .replace(/'nonce-[^']+'/, "'nonce-N'")
      .split("; ");
  }
  const sources = async (path: string, directive: string) =>
    (await policy(path)).find((d) => d.startsWith(`${directive} `))!.split(" ");

  beforeEach(() => {
    getClaims.mockReset();
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq"]) chain[method] = () => chain;
    chain.single = async () => ({ data: profile, error: null });
    createServerClient.mockImplementation(() => ({
      auth: { getClaims },
      rpc: vi.fn(async () => ({ data: null, error: null })),
      from: () => chain,
    }));
  });

  it.each([
    ["the landing page", "/"],
    ["sign-in", "/login"],
    ["password reset", "/forgot-password"],
    ["account setup", "/setup-account"],
    ["an invite", "/join/abc"],
  ])("gives %s exactly this list, signed out", async (_kind, path) => {
    getClaims.mockResolvedValue({ data: null });
    expect(await policy(path)).toEqual(PAGE_POLICY);
  });

  it.each([
    ["Home", "/dashboard"],
    ["the calendar", "/calendar"],
    ["a group's calendar", "/g/x/calendar"],
    ["an event", "/g/x/calendar/y"],
    ["Add event", "/g/x/calendar/new"],
    ["Edit event", "/g/x/calendar/y/edit"],
    ["a lesson", "/g/x/lectures/y"],
    ["the directory", "/g/x/directory"],
    ["Settings", "/settings"],
    ["Messages", "/messages"],
    ["church admin", "/admin/members"],
  ])("gives %s exactly this list, signed in", async (_kind, path) => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } } });
    expect(await policy(path)).toEqual(PAGE_POLICY);
  });

  it("adds React's eval and this computer only under next dev", async () => {
    getClaims.mockResolvedValue({ data: null });
    vi.stubEnv("NODE_ENV", "development");
    vi.resetModules();
    try {
      const { updateSession: inDevelopment } = await import("@/lib/supabase/middleware");
      const res = await inDevelopment(new NextRequest("http://localhost:3000/login", { headers: { host: "localhost:3000" } }));
      const list = res.headers.get("Content-Security-Policy")!.split("; ");
      expect(list.find((d) => d.startsWith("script-src "))).toContain("'unsafe-eval'");
      expect(list.find((d) => d.startsWith("connect-src "))).toContain("ws://localhost:*");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("hands the page the same policy, so Next's own scripts carry the nonce", async () => {
    getClaims.mockResolvedValue({ data: null });
    const res = await updateSession(new NextRequest("https://two42.io/login", { headers: { host: "two42.io" } }));
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(
      res.headers.get("Content-Security-Policy"),
    );
  });

  it("gives each response its own nonce", async () => {
    getClaims.mockResolvedValue({ data: null });
    const nonce = async () =>
      (await updateSession(new NextRequest("https://two42.io/", { headers: { host: "two42.io" } }))).headers
        .get("Content-Security-Policy")!
        .match(/'nonce-([^']+)'/)![1];
    expect(await nonce()).not.toBe(await nonce());
  });

  it("lets a lesson's thumbnail and video through", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } } });
    const lesson = { video_url: "https://youtu.be/jNQXAC9IVRw" };
    expect(await sources("/g/x/lectures", "img-src")).toContain(new URL(lessonThumbnail(lesson)!).origin);
    expect(await sources("/g/x/lectures/y", "frame-src")).toContain(new URL(lessonEmbedUrl(lesson)!).origin);
  });
});
