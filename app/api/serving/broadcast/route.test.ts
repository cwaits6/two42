// Unit test for the serving-broadcast cap-hit path. This is the
// only Tier A quota call site where a refusal changes the HTTP contract
// (429 + a specific error body) instead of silently skipping-and-logging,
// and the route's own comment states a cap-hit "must not be logged as a
// 0-recipient broadcast row" — this pins both the response shape and that
// the serving_broadcasts insert is never reached on a cap hit. Mocks
// reserveEmailQuota directly (its own fail-closed contract is already
// pinned by lib/email/quota.test.ts) and builds a minimal chainable stub
// for the cookie-bound and service Supabase clients, following the pattern
// in app/api/admin/email-domain/route.test.ts.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}));

const reserveEmailQuota = vi.fn();
vi.mock("@/lib/email/quota", () => ({
  reserveEmailQuota: (...args: unknown[]) => reserveEmailQuota(...args),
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
const servingBroadcastPayload = vi.fn();
vi.mock("@/lib/email/serving", () => ({
  sendServingBroadcastEmail: (...args: unknown[]) => sendServingBroadcastEmail(...args),
  servingBroadcastPayload: (...args: unknown[]) => servingBroadcastPayload(...args),
}));

const queueForNextReset = vi.fn();
vi.mock("@/lib/email/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/queue")>()),
  queueForNextReset: (...args: unknown[]) => queueForNextReset(...args),
}));
const { EmailQuotaReached } = await import("@/lib/email/queue");

vi.mock("@/lib/serving/config", () => ({
  getServingLinkMode: async () => "login",
}));

const { POST } = await import("@/app/api/serving/broadcast/route");

// A chainable query-builder stub: .eq()/.gte()/.lte()/.select() all return
// itself, and it resolves to `terminal` both via .single()/.maybeSingle()
// and via a plain `await` (the two shapes this route actually uses).
function chain(terminal: { data: unknown; error: unknown }) {
  const obj = {
    select: () => obj,
    eq: () => obj,
    gte: () => obj,
    lte: () => obj,
    insert: () => obj,
    single: async () => terminal,
    maybeSingle: async () => terminal,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(terminal).then(resolve, reject),
  };
  return obj;
}

function makeCookieClient(insertSpy: (payload: unknown) => { data: unknown; error: unknown }) {
  const tables: Record<string, { data: unknown; error: unknown }> = {
    profiles: { data: { id: "user-1" }, error: null },
    team_members: { data: { is_leader: false }, error: null },
    teams: {
      data: { id: "group-1", name: "Greeters", org_id: "org-1", group_id: "grp-1" },
      error: null,
    },
    serving_team_settings: { data: { enabled: true, window_weeks: 8 }, error: null },
    serving_signups: { data: [], error: null },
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
      return chain(tables[table]);
    },
  };
}

function makeServiceClient(members: unknown[]) {
  return {
    from() {
      return chain({
        data: members.map((profiles) => ({ profiles })),
        error: null,
      });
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
  reserveEmailQuota.mockReset();
  sendServingBroadcastEmail.mockReset().mockResolvedValue(undefined);
  servingBroadcastPayload.mockReset().mockImplementation(async (o: { to: string }) => ({ to: o.to }));
  queueForNextReset.mockReset().mockImplementation(async (_org: string, emails: unknown[]) => emails.length);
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

describe("POST /api/serving/broadcast — cap hit", () => {
  it("returns 429 and never inserts a serving_broadcasts row when the org is over cap", async () => {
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
    reserveEmailQuota.mockResolvedValue(false);

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: "Your organization has reached its daily email limit. Try again tomorrow.",
    });
    expect(insertSpy).not.toHaveBeenCalled();
  });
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
    // Cap hit short-circuits before the send loop but after the call
    // below, so this test doesn't need to also stub sendServingBroadcastEmail.
    reserveEmailQuota.mockResolvedValue(false);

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
    reserveEmailQuota.mockResolvedValue(true);

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(sendServingBroadcastEmail.mock.calls.map(([o]) => (o as { to: unknown }).to)).toEqual([
      "sam@example.com",
    ]);
    expect(reserveEmailQuota).toHaveBeenCalledWith(expect.anything(), 1);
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
    reserveEmailQuota.mockResolvedValue(true);

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(sendServingBroadcastEmail.mock.calls.map(([o]) => (o as { name: unknown }).name)).toEqual([
      "Sammy",
      null,
    ]);
  });
});

describe("POST /api/serving/broadcast — Resend's quota", () => {
  it("queues the refused email and the rest of the team for after the reset", async () => {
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
    reserveEmailQuota.mockResolvedValue(true);
    sendServingBroadcastEmail
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new EmailQuotaReached({ to: "pat@example.com" } as never));

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, queued: 2 });
    expect(sendServingBroadcastEmail).toHaveBeenCalledTimes(2);
    expect(queueForNextReset).toHaveBeenCalledWith(
      "org-1",
      [
        { profileId: "member-2", payload: { to: "pat@example.com" } },
        { profileId: "member-3", payload: { to: "kim@example.com" } },
      ],
      expect.objectContaining({ expiresAt: expect.any(Date) }),
    );
  });

  it("reports the recipients the queue could not keep", async () => {
    const insertSpy = vi.fn(() => ({ data: null, error: null }));
    createClient.mockResolvedValue(makeCookieClient(insertSpy));
    const member = { last_name: "Lee", preferred_name: null, role: "member", email_announcements: true };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com" },
        { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com" },
      ])
    );
    reserveEmailQuota.mockResolvedValue(true);
    sendServingBroadcastEmail.mockRejectedValueOnce(new EmailQuotaReached({ to: "sam@example.com" } as never));
    queueForNextReset.mockResolvedValueOnce(0);

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, queued: 0, unsent: 2 });
  });
});
