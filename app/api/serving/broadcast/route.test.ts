// Unit tests for the serving broadcast route: the org its branding is
// resolved for, who gets a push and who an email, how it counts the people
// told and the emails kept for after the quota resets, and what becomes of
// the note. Builds a minimal chainable stub for the cookie-bound and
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

const h = vi.hoisted(() => ({
  after: vi.fn(),
  /** What the push service answers for each person; anyone not named has no phone. */
  outcomes: {} as Record<string, string>,
  pushed: [] as Array<{ orgId: string; notices: Array<{ profileId: string; title: string; body: string; data: unknown }> }>,
  finish: vi.fn(async () => [] as unknown[]),
}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: h.after }));
vi.mock("@/supabase/functions/_shared/expo-push", () => ({
  createExpoPusher: () => ({
    pushEach: async (orgId: string, _toggle: null, notices: Array<{ profileId: string; title: string; body: string; data: unknown }>) => {
      h.pushed.push({ orgId, notices });
      return notices.map((notice) => h.outcomes[notice.profileId] ?? "no_phone");
    },
    finish: h.finish,
  }),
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
    update: step("update"),
    in: step("in"),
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

/** `pushOff` are the people who turned serving Push off; `closes` records what the send's row was closed with. */
function makeServiceClient(
  members: unknown[],
  calls: Call[] = [],
  pushOff: string[] = [],
  closes: Call[] = [],
  closeErrors: Array<{ message: string }> = [],
) {
  return {
    from(table: string) {
      if (table === "notification_choices") {
        return chain({ data: pushOff.map((profile_id) => ({ profile_id })), error: null }, calls);
      }
      if (table === "serving_broadcasts") return chain({ data: null, error: closeErrors.shift() ?? null }, closes);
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

type Recorded = { data: { id: string } | null; error: { message: string } | null };
const recorded = () => vi.fn<(payload: unknown) => Recorded>(() => ({ data: { id: "broadcast-1" }, error: null }));

function broadcastRequest(groupId = "group-1", message?: string) {
  return new Request("http://localhost/api/serving/broadcast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ groupId, message }),
  });
}

beforeEach(() => {
  createClient.mockReset();
  createServiceClient.mockReset();
  h.after.mockReset();
  h.finish.mockReset().mockResolvedValue([]);
  h.outcomes = {};
  h.pushed = [];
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
    const insertSpy = recorded();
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
    const insertSpy = recorded();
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
      const insertSpy = recorded();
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
    const insertSpy = recorded();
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
    const insertSpy = recorded();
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

  it("fails the send when no email went or was kept and no push may have gone", async () => {
    const insertSpy = recorded();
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

    expect(res.status).toBe(502);
  });

  it("reports the recipients whose email neither went nor was kept, beside those told", async () => {
    createClient.mockResolvedValue(makeCookieClient(recorded()));
    const member = { last_name: "Lee", preferred_name: null, role: "member", email_announcements: true };
    createServiceClient.mockResolvedValue(
      makeServiceClient([
        { ...member, id: "member-1", first_name: "Sam", email: "sam@example.com" },
        { ...member, id: "member-2", first_name: "Pat", email: "pat@example.com" },
      ])
    );
    sendServingBroadcastEmail.mockResolvedValueOnce(false).mockRejectedValue(new Error("quota"));

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, queued: 0, unsent: 1 });
  });
});

describe("POST /api/serving/broadcast — long lists", () => {
  it("emails every member of a team past one page, read for the team's org in a unique order", async () => {
    createClient.mockResolvedValue(makeCookieClient(recorded()));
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
    const pages = calls.filter(([method, columns]) => method === "select" && String(columns).startsWith("profiles(")).length;
    expect(pages).toBe(3);
    // The Push choices are read for the same church, a part of the team at a time.
    const selects = calls.filter(([method]) => method === "select").length;
    expect(calls.filter(([method, column, value]) => method === "eq" && column === "org_id" && value === "org-1")).toHaveLength(selects);
    expect(calls.filter(([method]) => method === "order")).toEqual(Array(pages).fill(["order", "profile_id"]));
  });

  it("counts a date as covered when its signup is past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn("America/New_York"));
    const calls: Call[] = [];
    const signups = [
      ...Array.from({ length: PAGE_SIZE }, () => ({ service_date: dates[0] })),
      ...dates.slice(1).map((service_date) => ({ service_date })),
    ];
    createClient.mockResolvedValue(makeCookieClient(recorded(), signups, calls));
    createServiceClient.mockResolvedValue(makeServiceClient([]));

    const res = await POST(broadcastRequest());

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Every upcoming date is covered — nothing to ask for!" });
    expect(calls.filter(([method]) => method === "order")[0]).toEqual(["order", "service_date"]);
  });
});

describe("POST /api/serving/broadcast — push first", () => {
  const base = { last_name: "Lee", preferred_name: null, role: "member", email_announcements: true, has_login: true };
  const emailed = () => sendServingBroadcastEmail.mock.calls.map(([o]) => (o as { to: string }).to);
  const pushedTo = () => h.pushed.flatMap(({ notices }) => notices.map((notice) => notice.profileId));

  async function send(
    members: unknown[],
    options: {
      pushOff?: string[];
      message?: string;
      insert?: ReturnType<typeof recorded>;
      closes?: Call[];
      closeErrors?: Array<{ message: string }>;
      sender?: unknown;
    } = {},
  ) {
    const insert = options.insert ?? recorded();
    const cookie = makeCookieClient(insert);
    if (options.sender) {
      const from = cookie.from.bind(cookie);
      cookie.from = (table: string) => (table === "profiles" ? chain({ data: options.sender, error: null }) : from(table));
    }
    createClient.mockResolvedValue(cookie);
    createServiceClient.mockResolvedValue(makeServiceClient(members, [], options.pushOff, options.closes, options.closeErrors));
    const res = await POST(broadcastRequest("group-1", options.message));
    return { res, insert };
  }

  it("pushes to a member whose phone takes it and sends them no email, counting everyone told once", async () => {
    h.outcomes = { "member-1": "reached" };
    const { res } = await send([
      { ...base, id: "member-1", first_name: "Sam", email: "sam@example.com" },
      { ...base, id: "member-2", first_name: "Pat", email: "pat@example.com" },
    ]);

    expect(res.status).toBe(200);
    // An app version installed before pushes reads `sent` alone.
    expect(await res.json()).toMatchObject({ sent: 2, queued: 0 });
    expect(emailed()).toEqual(["pat@example.com"]);
    expect(h.pushed).toHaveLength(1);
    expect(h.pushed[0].orgId).toBe("org-1");
    expect(h.pushed[0].notices[0]).toMatchObject({
      profileId: "member-1",
      title: "Greeters",
      data: { kind: "serving", groupId: "grp-1", teamId: "group-1" },
    });
  });

  it.each(["no_phone", "refused", "gone", "unsent", "unknown"])(
    "emails a member with Email on whose push answered %s",
    async (outcome) => {
      h.outcomes = { "member-1": outcome };
      const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com" }]);

      expect(await res.json()).toMatchObject({ sent: 1 });
      expect(emailed()).toEqual(["sam@example.com"]);
      // Once, whatever it answered.
      expect(pushedTo()).toEqual(["member-1"]);
    },
  );

  it("sends no push to a member with Push off, without an account or pending", async () => {
    h.outcomes = { "member-1": "reached", "member-2": "reached", "member-3": "reached" };
    const { res } = await send(
      [
        { ...base, id: "member-1", first_name: "Sam", email: "sam@example.com" },
        { ...base, id: "member-2", first_name: "Pat", email: "pat@example.com", has_login: false },
        { ...base, id: "member-3", first_name: "Kim", email: "kim@example.com", role: "pending" },
      ],
      { pushOff: ["member-1"] },
    );

    expect(await res.json()).toMatchObject({ sent: 2 });
    expect(h.pushed).toEqual([]);
    expect(emailed()).toEqual(["sam@example.com", "pat@example.com"]);
  });

  it("pushes to a member with Email off, and to one with an account and no address", async () => {
    h.outcomes = { "member-1": "reached", "member-2": "reached" };
    const { res } = await send([
      { ...base, id: "member-1", first_name: "Sam", email: "sam@example.com", email_announcements: false },
      { ...base, id: "member-2", first_name: "Pat", email: null },
    ]);

    expect(await res.json()).toMatchObject({ sent: 2 });
    expect(pushedTo()).toEqual(["member-1", "member-2"]);
    expect(emailed()).toEqual([]);
  });

  it("answers that nobody can be reached when both of everyone's switches are off, and records no send", async () => {
    const { res, insert } = await send(
      [{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com", email_announcements: false }],
      { pushOff: ["member-1"] },
    );

    expect(res.status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
    expect(h.pushed).toEqual([]);
  });

  it("answers that nobody can be reached when Push is on with no phone and Email is off, and takes the note back", async () => {
    const closes: Call[] = [];
    const { res } = await send(
      [{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com", email_announcements: false }],
      { message: "Please help", closes },
    );

    expect(res.status).toBe(400);
    expect(closes.find(([method]) => method === "update")).toEqual(["update", { recipient_count: 0, note: null }]);
  });

  it("counts a member whose every phone refused and who gets no email as not told", async () => {
    h.outcomes = { "member-1": "reached", "member-2": "refused" };
    const { res } = await send([
      { ...base, id: "member-1", first_name: "Sam", email: null },
      { ...base, id: "member-2", first_name: "Pat", email: null },
    ]);

    expect(await res.json()).toMatchObject({ sent: 1, unsent: 1 });
  });

  it("keeps the note of a send that told people, written before anything went out", async () => {
    h.outcomes = { "member-1": "reached" };
    const closes: Call[] = [];
    const insert = recorded();
    insert.mockImplementation((payload: unknown) => {
      expect(h.pushed).toEqual([]);
      expect(payload).toMatchObject({ team_id: "group-1", sent_by: "user-1", note: "Line one\nLine two" });
      return { data: { id: "broadcast-1" }, error: null };
    });
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: null }], {
      message: "  Line one\nLine two  ",
      insert,
      closes,
    });

    expect(res.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(closes.find(([method]) => method === "update")).toEqual(["update", { recipient_count: 1 }]);
    expect(closes.filter(([method]) => method === "eq")).toEqual([
      ["eq", "org_id", "org-1"],
      ["eq", "id", "broadcast-1"],
    ]);
  });

  it("stores no note for a send without one", async () => {
    h.outcomes = { "member-1": "reached" };
    const { insert } = await send([{ ...base, id: "member-1", first_name: "Sam", email: null }]);
    expect(insert.mock.calls[0][0]).toMatchObject({ note: null });
  });

  it("sends nothing when the send cannot be recorded", async () => {
    const insert = recorded().mockReturnValue({ data: null, error: { message: "refused" } });
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com" }], { insert });

    expect(res.status).toBe(500);
    expect(h.pushed).toEqual([]);
    expect(emailed()).toEqual([]);
  });

  it("fails for everyone when every phone refused and nobody gets an email, and takes the note back", async () => {
    h.outcomes = { "member-1": "refused" };
    const closes: Call[] = [];
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: null }], { message: "Please help", closes });

    expect(res.status).toBe(502);
    expect(closes.find(([method]) => method === "update")).toEqual(["update", { recipient_count: 0, note: null }]);
  });

  it("takes the note back on a second try when the first write fails", async () => {
    h.outcomes = { "member-1": "refused" };
    const closes: Call[] = [];
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: null }], {
      message: "Please help",
      closes,
      closeErrors: [{ message: "timeout" }],
    });

    expect(res.status).toBe(502);
    expect(closes.filter(([method]) => method === "update")).toEqual([
      ["update", { recipient_count: 0, note: null }],
      ["update", { recipient_count: 0, note: null }],
    ]);
  });

  it("closes the send's row once when the write lands", async () => {
    h.outcomes = { "member-1": "reached" };
    const closes: Call[] = [];
    await send([{ ...base, id: "member-1", first_name: "Sam", email: null }], { closes });

    expect(closes.filter(([method]) => method === "update")).toEqual([["update", { recipient_count: 1 }]]);
  });

  it("says it could not confirm when nobody was told and a push may have gone, and keeps the note", async () => {
    h.outcomes = { "member-1": "unknown", "member-2": "refused" };
    const closes: Call[] = [];
    const { res } = await send(
      [
        { ...base, id: "member-1", first_name: "Sam", email: null },
        { ...base, id: "member-2", first_name: "Pat", email: null },
      ],
      { message: "Please help", closes },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 0, queued: 0, unsent: 2, unconfirmed: true });
    expect(closes.find(([method]) => method === "update")).toEqual(["update", { recipient_count: 0 }]);
  });

  it("does not hold the note back for an email that waits for the daily limit", async () => {
    sendServingBroadcastEmail.mockResolvedValue(true);
    const closes: Call[] = [];
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com", has_login: false }], {
      message: "Please help",
      closes,
    });

    const body = await res.json();
    expect(body).toMatchObject({ sent: 0, queued: 1 });
    expect(body.unconfirmed).toBeUndefined();
    expect(closes.find(([method]) => method === "update")).toEqual(["update", { recipient_count: 0 }]);
  });

  it("names the sender and the start of the note in the push, and the whole note in the email", async () => {
    h.outcomes = { "member-1": "reached" };
    const note = `First line\n${"long ".repeat(60)}end`;
    await send(
      [
        { ...base, id: "member-1", first_name: "Sam", email: null },
        { ...base, id: "member-2", first_name: "Pat", email: "pat@example.com", has_login: false },
      ],
      { message: note, sender: { id: "user-1", first_name: "Dana", last_name: "Cole", preferred_name: null, suffix: null } },
    );

    const { body } = h.pushed[0].notices[0];
    expect(body).toMatch(/^Dana Cole is looking for someone to serve/);
    expect(body).toContain("“First line long long");
    expect(body.endsWith("…”")).toBe(true);
    expect(body).not.toContain("end");
    expect((sendServingBroadcastEmail.mock.calls[0][0] as { message: string }).message).toBe(note);
  });

  it("uses the monthly words in the push when the sender has no name saved", async () => {
    h.outcomes = { "member-1": "reached" };
    await send([{ ...base, id: "member-1", first_name: "Sam", email: null }]);
    expect(h.pushed[0].notices[0].body).toMatch(/still need/);
  });

  it("reads the receipts once it has answered, and emails a member whose phone refused late without changing a number", async () => {
    h.outcomes = { "member-1": "reached" };
    const { res } = await send([{ ...base, id: "member-1", first_name: "Sam", email: "sam@example.com" }]);
    expect(await res.json()).toMatchObject({ sent: 1 });
    expect(emailed()).toEqual([]);
    expect(h.after).toHaveBeenCalledTimes(1);

    h.finish.mockResolvedValue([{ notice: h.pushed[0].notices[0], outcome: "refused" }]);
    vi.useFakeTimers();
    try {
      const followUp = h.after.mock.calls[0][0]();
      await vi.runAllTimersAsync();
      await followUp;
    } finally {
      vi.useRealTimers();
    }
    expect(emailed()).toEqual(["sam@example.com"]);
    // The push is never sent again.
    expect(pushedTo()).toEqual(["member-1"]);
  });
});
