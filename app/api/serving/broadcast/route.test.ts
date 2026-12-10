// Unit tests for the serving broadcast route: the org its branding is
// resolved for, who it mails, and how it counts emails kept for after the
// quota resets. Builds a minimal chainable stub for the cookie-bound and
// service Supabase clients, following the pattern in
// app/api/admin/email-domain/route.test.ts.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}));

// Mocked directly (rather than left to run for real against the loosely
// shaped service-client stub below) so the org-id anchor threaded into these
// two tenancy-sensitive service-role reads is actually pinned by an
// assertion, not just silently degraded to a platform default.
const resolveEmailBranding = vi.fn();
vi.mock("@/lib/email/identity", () => ({
  resolveEmailBranding: (...args: unknown[]) => resolveEmailBranding(...args),
}));

const sendServingBroadcastEmail = vi.fn();
vi.mock("@/lib/email/serving", () => ({
  sendServingBroadcastEmail: (...args: unknown[]) => sendServingBroadcastEmail(...args),
}));

vi.mock("@/lib/serving/config", () => ({
  getServingLinkMode: async () => "login",
}));

const { POST } = await import("@/app/api/serving/broadcast/route");
const { PAGE_SIZE } = await import("@/lib/supabase/fetchAll");
const { teamServiceDates, todayIn } = await import("@/lib/serving/dates");

type Call = [method: string, ...args: unknown[]];

// A chainable query-builder stub: the filters all return itself, and it
// resolves to `terminal` both via .single()/.maybeSingle() and via a plain
// `await` (the two shapes this route actually uses). A list read is cut to
// its .range() window, or to the API's row limit without one, and `calls`
// records what a read was built from.
const API_MAX_ROWS = 1000;
function chain(terminal: { data: unknown; error: unknown }, calls: Call[] = []) {
  let window: [number, number] | null = null;
  const step =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push([method, ...args]);
      return obj;
    };
  const obj = {
    select: step("select"),
    eq: step("eq"),
    gte: step("gte"),
    lte: step("lte"),
    order: step("order"),
    insert: step("insert"),
    range: (from: number, to: number) => {
      window = [from, to];
      return obj;
    },
    single: async () => terminal,
    maybeSingle: async () => terminal,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(
        Array.isArray(terminal.data)
          ? { ...terminal, data: terminal.data.slice(window?.[0] ?? 0, (window?.[1] ?? API_MAX_ROWS - 1) + 1) }
          : terminal
      ).then(resolve, reject),
  };
  return obj;
}

function makeCookieClient(
  insertSpy: (payload: unknown) => { data: unknown; error: unknown },
  signups: { service_date: string }[] = [],
  calls: Call[] = []
) {
  const tables: Record<string, { data: unknown; error: unknown }> = {
    profiles: { data: { id: "user-1" }, error: null },
    team_members: { data: { is_leader: false }, error: null },
    teams: {
      data: { id: "group-1", name: "Greeters", org_id: "org-1", group_id: "grp-1" },
      error: null,
    },
    serving_team_settings: { data: { enabled: true, window_weeks: 8 }, error: null },
    serving_signups: { data: signups, error: null },
    group_settings: { data: null, error: null },
    organizations: { data: { timezone: "America/New_York" }, error: null },
  };

  return {
    auth: {
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
    },
    // The caller manages the team's group's teams, and does not lead the team itself.
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      if (table === "serving_broadcasts") {
        return { insert: (payload: unknown) => chain(insertSpy(payload)) };
      }
      return chain(tables[table], table === "serving_signups" ? calls : []);
    },
  };
}

function makeServiceClient(members: unknown[], calls: Call[] = []) {
  return {
    from() {
      return chain(
        {
          data: members.map((profiles) => ({ profiles })),
          error: null,
        },
        calls
      );
    },
  };
}

function broadcastRequest(groupId = "group-1") {
  return new Request("http://localhost/api/serving/broadcast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ groupId }),
  });
}

beforeEach(() => {
  createClient.mockReset();
  createServiceClient.mockReset();
  sendServingBroadcastEmail.mockReset().mockResolvedValue(false);
  resolveEmailBranding.mockReset().mockResolvedValue({
    orgName: "Grace Fellowship",
    fromAddress: "noreply@grace.church",
    baseUrl: "https://grace.church",
    accent: "#B85C38",
    replyTo: null,
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/serving/broadcast — email branding", () => {
  it("resolves branding for the group's own org, not a default", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        {
          id: "member-1",
          first_name: "Sam",
          last_name: "Lee",
          preferred_name: null,
          email: "sam@example.com",
          role: "member",
          email_announcements: true,
        },
      ])
    );
    await POST(broadcastRequest());

    // teams in makeCookieClient's stub carries org_id: "org-1" — the
    // anchor this call must be threaded from, not a sibling row's id.
    expect(resolveEmailBranding).toHaveBeenCalledWith("org-1");
  });
});

describe("POST /api/serving/broadcast — serving email switch", () => {
  it("leaves out a member who turned serving emails off", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    const member = { last_name: "Lee", preferred_name: null, role: "member" };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com", email_announcements: true },
        { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com", email_announcements: false },
      ])
    );

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(sendServingBroadcastEmail.mock.calls.map(([o]) => (o as { to: unknown }).to)).toEqual([
      "sam@example.com",
    ]);
  });
});

describe("POST /api/serving/broadcast — stopping the emails", () => {
  it("gives only a member without an account the link and headers, signed for the team's org", async () => {
    vi.stubEnv("SERVING_LINK_SECRET", "test-secret");
    try {
      const insertSpy = vi.fn(() => ({ data: null, error: null }));
      createClient.mockResolvedValue(makeCookieClient(insertSpy));
      const member = { last_name: "Lee", role: "member", email_announcements: true };
      createServiceClient.mockResolvedValue(
        makeServiceClient([
          { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com", has_login: true },
          { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com", has_login: false },
        ])
      );

      expect((await POST(broadcastRequest())).status).toBe(200);

      const [withAccount, without] = sendServingBroadcastEmail.mock.calls.map(
        ([o]) => (o as { unsubscribe: { url: string; headers: Record<string, string> } | null }).unsubscribe
      );
      expect(withAccount).toBeNull();
      expect(without!.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
      const { verifyUnsubscribeToken } = await import("@/lib/serving/unsubscribe");
      const named = verifyUnsubscribeToken(new URL(without!.url).searchParams.get("token")!);
      expect(named).toMatchObject({ p: "member-2" });
      expect(named!.o).toBe("org-1");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("POST /api/serving/broadcast — greeting", () => {
  it("greets each member by preferred or first name, and by no name when both are missing", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    const member = { last_name: "Lee", role: "member", email_announcements: true };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", preferred_name: "Sammy", email: "sam@example.com" },
        { ...member, id: "member-2", first_name: null, preferred_name: null, email: "anon@example.com" },
      ])
    );

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(sendServingBroadcastEmail.mock.calls.map(([o]) => (o as { name: unknown }).name)).toEqual([
      "Sammy",
      null,
    ]);
  });
});

describe("POST /api/serving/broadcast — Resend's quota", () => {
  it("counts the emails kept for after the reset apart from those sent, each lapsing after the last open date", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    const member = { last_name: "Lee", preferred_name: null, role: "member", email_announcements: true };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com" },
        { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com" },
        { ...member, id: "member-3", first_name: "Kim", email: "kim@example.com" },
      ])
    );
    sendServingBroadcastEmail.mockResolvedValueOnce(false).mockResolvedValue(true);

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, queued: 2 });
    expect(sendServingBroadcastEmail.mock.calls.map(([, target]) => (target as { profileId: string }).profileId)).toEqual([
      "member-1",
      "member-2",
      "member-3",
    ]);
    expect(sendServingBroadcastEmail.mock.calls[0][1]).toEqual({ profileId: "member-1", expiresAt: expect.any(Date) });
  });

  it("reports the recipients whose email neither went nor was kept", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    const member = { last_name: "Lee", preferred_name: null, role: "member", email_announcements: true };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com" },
        { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com" },
      ])
    );
    sendServingBroadcastEmail.mockRejectedValue(new Error("quota"));

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, queued: 0, unsent: 2 });
  });
});

describe("POST /api/serving/broadcast — long lists", () => {
  it("emails every member of a team past one page, read for the team's org in a unique order", async () => {
    createClient.mockResolvedValue(makeCookieClient(vi.fn(() => ({ data: null, error: null }))));
    const calls: Call[] = [];
    const members = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
      id: `member-${i}`,
      first_name: "Sam",
      last_name: "Lee",
      preferred_name: null,
      email: `sam${i}@example.com`,
      role: "member",
      email_announcements: true,
    }));
    createServiceClient.mockResolvedValue(makeServiceClient(members, calls));

    const res = await POST(broadcastRequest());

    expect(await res.json()).toMatchObject({ sent: PAGE_SIZE + 1 });
    expect(sendServingBroadcastEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: `sam${PAGE_SIZE}@example.com` }),
      expect.anything()
    );
    // One set of filters per page: every page keeps the org filter and ends on the unique column.
    const pages = calls.filter(([method]) => method === "select").length;
    expect(pages).toBe(3);
    expect(calls.filter(([method, column, value]) => method === "eq" && column === "org_id" && value === "org-1")).toHaveLength(pages);
    expect(calls.filter(([method]) => method === "order")).toEqual(Array(pages).fill(["order", "profile_id"]));
  });

  it("counts a date as covered when its signup is past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn("America/New_York"));
    const calls: Call[] = [];
    const signups = [
      ...Array.from({ length: PAGE_SIZE }, () => ({ service_date: dates[0] })),
      ...dates.slice(1).map((service_date) => ({ service_date })),
    ];
    createClient.mockResolvedValue(makeCookieClient(vi.fn(() => ({ data: null, error: null })), signups, calls));
    createServiceClient.mockResolvedValue(makeServiceClient([]));

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Every upcoming date is covered — nothing to ask for!" });
    expect(calls.filter(([method]) => method === "order")[0]).toEqual(["order", "service_date"]);
  });
});
