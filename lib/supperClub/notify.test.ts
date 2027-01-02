// Supper club notices go out on the service client, which bypasses row
// security, so the recipient filters in notify.ts are the only thing between
// a home address's table and someone who left it or asked for no notice. The
// fake client applies every `.eq()` / `.in()` / `.is()` predicate to the rows
// it holds, so a dropped filter changes who is mailed.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => createServiceClient() }));

const send = vi.fn();
vi.mock("resend", () => ({
  // A regular function: sendEmail() calls `new Resend(...)`.
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send } };
  }),
}));

// A gate of its own per send, so a quota met in one test leaves the next untouched.
vi.mock("@/lib/email/send", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/send")>();
  return { ...actual, sendEmail: (p: never, o: object = {}) => actual.sendEmail(p, { ...o, gate: { until: 0 } }) };
});

vi.mock("@/lib/email/identity", () => ({
  resolveEmailBranding: async () => ({
    orgName: "Hillside",
    replyTo: null,
    accent: "#B85C38",
    fromAddress: "noreply@hillside.example",
    baseUrl: "https://two42.example",
  }),
  formatFromHeader: (name: string, address: string) => `${name} <${address}>`,
}));

const queueForNextReset = vi.fn<(payload: unknown, target: unknown) => Promise<boolean>>(async () => true);
vi.mock("@/lib/email/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/queue")>()),
  queueForNextReset: (payload: unknown, target: unknown) => queueForNextReset(payload, target),
}));

vi.mock("@/lib/time/orgZone", () => ({ orgTimeZoneById: async () => "America/Chicago" }));

vi.mock("@/lib/log", () => ({ logError: () => {}, logWarn: () => {}, logInfo: () => {} }));

interface Pushed {
  profileId: string;
  title: string;
  body: string;
  data: unknown;
}
const h = vi.hoisted(() => ({
  /** What the push service answers for each person; anyone not named has no phone. */
  outcomes: {} as Record<string, string>,
  pushed: [] as Array<{ orgId: string; notice: Pushed }>,
  finish: vi.fn(async () => [] as unknown[]),
}));
vi.mock("@/supabase/functions/_shared/expo-push", () => ({
  createExpoPusher: () => ({
    pushEach: async (orgId: string, _toggle: null, notices: Pushed[]) => {
      for (const notice of notices) h.pushed.push({ orgId, notice });
      return notices.map((notice) => h.outcomes[notice.profileId] ?? "no_phone");
    },
    finish: h.finish,
  }),
}));

const { notifyRotationDeleted, notifySuppersMoved, notifyTablesPublished, prepareDateDeletedEmails } = await import("@/lib/supperClub/notify");

const ORG = "org-a";
const OTHER_ORG = "org-b";
const OLD = "2031-01-05T00:00:00.000Z";
const NEW = "2031-01-12T00:00:00.000Z";

type Row = Record<string, unknown>;

const person = (id: string, extra: Row = {}): Row => ({
  id,
  org_id: ORG,
  email: `${id}@hillside.church`,
  first_name: id,
  preferred_name: null,
  role: "member",
  email_supper_club: true,
  // Without an account unless a test says otherwise, so no push may go to them.
  has_login: false,
  ...extra,
});

/** The seeded rows, with these people given an account. */
function withAccounts(ids: string[], pushOff: string[] = []): Record<string, Row[]> {
  const rows = seed();
  rows.profiles = rows.profiles.map((p) => (ids.includes(p.id as string) ? { ...p, has_login: true } : p));
  rows.notification_choices = [
    ...pushOff.map((profile_id) => ({ org_id: ORG, profile_id, push_supper_club: false })),
    { org_id: OTHER_ORG, profile_id: "gina", push_supper_club: false },
  ];
  return rows;
}

const pushedTo = () => h.pushed.map(({ notice }) => notice.profileId).sort();


function seed(): Record<string, Row[]> {
  return {
    supper_rotations: [
      { org_id: ORG, id: "s1", group_id: "g1", title: "Supper Club", status: "published" },
      { org_id: OTHER_ORG, id: "s1", group_id: "g9", title: "Other Supper", status: "published" },
    ],
    suppers: [
      { org_id: ORG, id: "d1", table_id: "t1", rotation_id: "s1", rotation_date_id: "rd1", group_id: "g1", starts_at: NEW, host_party_id: "p-host" },
      { org_id: ORG, id: "d2", table_id: "t2", rotation_id: "s1", rotation_date_id: "rd2", group_id: "g1", starts_at: NEW, host_party_id: "p-other" },
      { org_id: OTHER_ORG, id: "d9", table_id: "t1", rotation_id: "s1", rotation_date_id: "rd1", group_id: "g9", starts_at: NEW, host_party_id: "p-x" },
    ],
    supper_seats: [
      { org_id: ORG, rotation_id: "s1", table_id: "t1", party_id: "p-host", left_at: null },
      { org_id: ORG, rotation_id: "s1", table_id: "t1", party_id: "p-on", left_at: null },
      { org_id: ORG, rotation_id: "s1", table_id: "t1", party_id: "p-off", left_at: null },
      { org_id: ORG, rotation_id: "s1", table_id: "t1", party_id: "p-gone", left_at: "2030-12-01T00:00:00.000Z" },
      { org_id: ORG, rotation_id: "s1", table_id: "t1", party_id: "p-pending", left_at: null },
      { org_id: ORG, rotation_id: "s1", table_id: "t2", party_id: "p-other", left_at: null },
      // Another church's seat on a table with the same id must never count.
      { org_id: OTHER_ORG, rotation_id: "s1", table_id: "t1", party_id: "p-x", left_at: null },
    ],
    supper_party_members: [
      { org_id: ORG, rotation_id: "s1", party_id: "p-host", profile_id: "mover" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-host", profile_id: "partner" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-on", profile_id: "gina" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-off", profile_id: "oscar" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-gone", profile_id: "wendy" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-pending", profile_id: "pat" },
      { org_id: ORG, rotation_id: "s1", party_id: "p-other", profile_id: "olga" },
      { org_id: OTHER_ORG, rotation_id: "s1", party_id: "p-x", profile_id: "xavier" },
    ],
    profiles: [
      person("mover"),
      person("partner"),
      person("gina"),
      person("oscar", { email_supper_club: false }),
      person("wendy"),
      person("pat", { role: "pending" }),
      person("olga"),
      person("xavier", { org_id: OTHER_ORG }),
    ],
  };
}

interface Chain {
  table: string;
  orgIds: unknown[];
}

/** `fails` says which read of a table, counted from 1, answers an error. */
function fakeClient(rows: Record<string, Row[]>, fails: (table: string, nth: number) => boolean = () => false) {
  const chains: Chain[] = [];
  const client = {
    from(table: string) {
      const chain: Chain = { table, orgIds: [] };
      chains.push(chain);
      const failed = fails(table, chains.filter((c) => c.table === table).length);
      const tests: Array<(row: Row) => boolean> = [];
      let single = false;
      const result = () => {
        if (failed) return { data: null, error: { message: "unreachable" } };
        const found = (rows[table] ?? []).filter((row) => tests.every((t) => t(row)));
        return { data: single ? (found[0] ?? null) : found, error: null };
      };
      const q = {
        select: () => q,
        order: () => q,
        eq(col: string, val: unknown) {
          if (col === "org_id") chain.orgIds.push(val);
          tests.push((row) => row[col] === val);
          return q;
        },
        in(col: string, vals: unknown[]) {
          tests.push((row) => vals.includes(row[col]));
          return q;
        },
        is(col: string, val: null) {
          tests.push((row) => row[col] === val);
          return q;
        },
        maybeSingle() {
          single = true;
          return Promise.resolve(result());
        },
        then(resolve: (v: unknown) => unknown) {
          return resolve(result());
        },
      };
      return q;
    },
  };
  return { client, chains };
}

function ended(): Record<string, Row[]> {
  const rows = seed();
  rows.supper_rotations = rows.supper_rotations.map((s) => ({ ...s, status: "ended" }));
  return rows;
}

const sentTo = () => send.mock.calls.map(([msg]) => (msg as { to: string }).to).sort();

beforeEach(() => {
  h.outcomes = {};
  h.pushed = [];
  h.finish.mockReset().mockResolvedValue([]);
});

describe("notifySuppersMoved", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "x" }, error: null });
  });

  it("emails everyone still at the table who wants Supper club email, except the person who moved it", async () => {
    const { client, chains } = fakeClient(seed());
    createServiceClient.mockResolvedValue(client);

    const result = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(result.result).toEqual({ sent: 2, failed: 0 });
    for (const chain of chains) expect(chain.orgIds, chain.table).toEqual([ORG]);
  });

  it("sends nothing when the supper's time did not change", async () => {
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);

    const result = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: NEW }], "mover");

    expect(send).not.toHaveBeenCalled();
    expect(result.result).toEqual({ sent: 0, failed: 0 });
  });

  it("sends nothing for a supper of an ended rotation", async () => {
    createServiceClient.mockResolvedValue(fakeClient(ended()).client);

    const result = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(send).not.toHaveBeenCalled();
    expect(result.result).toEqual({ sent: 0, failed: 0 });
  });

  it("counts a send the email provider rejects as failed and keeps going", async () => {
    send.mockImplementation(async (msg: { to: string }) =>
      msg.to === "gina@hillside.church"
        ? { data: null, error: { name: "validation_error", message: "rejected" } }
        : { data: { id: "x" }, error: null },
    );
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);

    const result = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(result.result).toEqual({ sent: 1, failed: 1 });
  });
  it("queues the rest for after the reset once the provider answers with its daily quota", async () => {
    send.mockResolvedValue({ data: null, error: { name: "daily_quota_exceeded", message: "quota" } });
    queueForNextReset.mockClear();
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);

    const result = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(result.result).toEqual({ sent: 0, failed: 0, queued: 2 });
    const kept = queueForNextReset.mock.calls.map(([payload, target]) => [
      (payload as { to: string }).to,
      target,
    ]);
    expect(kept.sort()).toEqual([
      ["gina@hillside.church", { orgId: ORG, profileId: "gina" }],
      ["partner@hillside.church", { orgId: ORG, profileId: "partner" }],
    ]);
  });
});

describe("notifyTablesPublished", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "x" }, error: null });
  });

  it("emails only the people named who are still seated and want Supper club email, all within the church", async () => {
    const { client, chains } = fakeClient(seed());
    createServiceClient.mockResolvedValue(client);

    // Olga is seated but not named; Xavier is named but in another church.
    const result = await notifyTablesPublished(ORG, "s1", [
      "mover",
      "partner",
      "gina",
      "oscar",
      "wendy",
      "pat",
      "xavier",
    ]);

    expect(sentTo()).toEqual(["gina@hillside.church", "mover@hillside.church", "partner@hillside.church"]);
    expect(result.result).toEqual({ sent: 3, failed: 0 });
    expect(chains.length).toBeGreaterThan(0);
    for (const chain of chains) expect(chain.orgIds, chain.table).toEqual([ORG]);
  });

  it("sends nothing for an ended rotation", async () => {
    createServiceClient.mockResolvedValue(fakeClient(ended()).client);
    expect((await notifyTablesPublished(ORG, "s1", ["mover", "partner", "gina"])).result).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when nobody is named", async () => {
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);
    expect((await notifyTablesPublished(ORG, "s1", [])).result).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("prepareDateDeletedEmails", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "x" }, error: null });
  });

  it("emails everyone still at the date's suppers who wants Supper club email, except the person deleting it, all within the church", async () => {
    const { client, chains } = fakeClient(seed());
    createServiceClient.mockResolvedValue(client);

    const deliver = await prepareDateDeletedEmails(ORG, "rd1", "mover");
    expect(send).not.toHaveBeenCalled();
    const result = await deliver();

    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(send.mock.calls[0][0]).toMatchObject({ subject: expect.stringContaining("is off") });
    expect(result.result).toEqual({ sent: 2, failed: 0 });
    for (const chain of chains) expect(chain.orgIds, chain.table).toEqual([ORG]);
  });

  it("emails a person at two of the date's suppers once", async () => {
    const rows = seed();
    rows.suppers = rows.suppers.map((d) => (d.id === "d2" ? { ...d, rotation_date_id: "rd1" } : d));
    rows.supper_seats.push({ org_id: ORG, rotation_id: "s1", table_id: "t2", party_id: "p-on", left_at: null });
    createServiceClient.mockResolvedValue(fakeClient(rows).client);

    await (await prepareDateDeletedEmails(ORG, "rd1", "mover"))();

    expect(sentTo()).toEqual(["gina@hillside.church", "olga@hillside.church", "partner@hillside.church"]);
  });

  it("sends nothing for an ended rotation or a date with no suppers", async () => {
    createServiceClient.mockResolvedValue(fakeClient(ended()).client);
    expect((await (await prepareDateDeletedEmails(ORG, "rd1", "mover"))()).result).toEqual({ sent: 0, failed: 0 });
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);
    expect((await (await prepareDateDeletedEmails(ORG, "rd-none", "mover"))()).result).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("notifyRotationDeleted", () => {
  const inTime = () => ({ answerBy: Date.now() + 50_000, stopBy: Date.now() + 57_000 });
  const deleted = (people: [string, "signed_up" | "supper" | "waiting"][]) => ({
    groupId: "g1",
    title: "Supper Club",
    people: people.map(([profileId, notice]) => ({ profileId, notice })),
  });

  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "x" }, error: null });
  });

  it("tells each person once why, by push first, reading only who can be reached in this church", async () => {
    h.outcomes = { gina: "reached", partner: "refused" };
    const { client, chains } = fakeClient(withAccounts(["gina", "partner"]));
    createServiceClient.mockResolvedValue(client);

    const { result } = await notifyRotationDeleted(
      ORG,
      deleted([["gina", "supper"], ["partner", "waiting"], ["olga", "signed_up"], ["oscar", "supper"], ["pat", "supper"], ["xavier", "supper"]]),
      inTime(),
    );

    expect(h.pushed.map(({ notice }) => [notice.profileId, notice.title, notice.body, notice.data])).toEqual([
      ["gina", "Your suppers are off", "Supper Club won't go ahead, so your suppers still to come are off.", { kind: "supper_club", groupId: "g1" }],
      ["partner", "Supper club is off", "Supper Club won't go ahead, so you're no longer waiting for a table.", { kind: "supper_club", groupId: "g1" }],
    ]);
    expect(sentTo()).toEqual(["olga@hillside.church", "partner@hillside.church"]);
    const toOlga = send.mock.calls.map(([m]) => m as { to: string; subject: string; html: string }).find((m) => m.to.startsWith("olga"));
    expect(toOlga?.subject).toBe("Supper Club is off");
    expect(toOlga?.html).toContain("Your sign-up has been deleted");
    expect(toOlga?.html).toContain("/g/g1/supper-club");
    // Oscar turned email off and has no account, Pat is pending: neither counts as missed.
    expect(result).toEqual({ sent: 3, failed: 0 });
    expect(new Set(chains.map((c) => c.table))).toEqual(new Set(["profiles", "notification_choices"]));
    for (const chain of chains) expect(chain.orgIds, chain.table).toEqual([ORG]);
  });

  it("counts a person neither a push nor an email reached as missed", async () => {
    send.mockResolvedValue({ data: null, error: { name: "validation_error", message: "rejected" } });
    createServiceClient.mockResolvedValue(fakeClient(seed()).client);
    expect((await notifyRotationDeleted(ORG, deleted([["gina", "supper"]]), inTime())).result).toEqual({ sent: 0, failed: 1 });
  });

  it("reads a whole rotation's people in parts, and tells every one", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `p${i}`);
    const { client, chains } = fakeClient({ profiles: ids.map((id) => person(id)) });
    createServiceClient.mockResolvedValue(client);
    const { result } = await notifyRotationDeleted(ORG, deleted(ids.map((id) => [id, "signed_up"])), inTime());
    expect(chains.filter((c) => c.table === "profiles")).toHaveLength(3);
    expect(result).toEqual({ sent: 230, failed: 0 });
  });

  it("fails and sends nothing when one part of the people can't be read, so nobody is left out unsaid", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `p${i}`);
    const { client } = fakeClient({ profiles: ids.map((id) => person(id, { has_login: true })) }, (table, nth) => table === "profiles" && nth === 2);
    createServiceClient.mockResolvedValue(client);
    await expect(notifyRotationDeleted(ORG, deleted(ids.map((id) => [id, "signed_up"])), inTime())).rejects.toThrow(
      "Failed to load Supper club recipients",
    );
    expect(send).not.toHaveBeenCalled();
    expect(h.pushed).toEqual([]);
  });

  it("answers by its deadline when an email stalls, and counts that person and everyone after them as missed", async () => {
    vi.useFakeTimers();
    try {
      send.mockResolvedValueOnce({ data: { id: "x" }, error: null }).mockReturnValue(new Promise(() => {}));
      createServiceClient.mockResolvedValue(fakeClient(seed()).client);
      const started = Date.now();
      const answer = notifyRotationDeleted(ORG, deleted([["gina", "supper"], ["partner", "supper"], ["olga", "supper"]]), inTime());
      await vi.runAllTimersAsync();
      expect((await answer).result).toEqual({ sent: 1, failed: 2 });
      expect(Date.now() - started).toBeLessThanOrEqual(50_000);
      expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up on a stalled read soon after its deadline, and starts no send when the read comes back", async () => {
    vi.useFakeTimers();
    try {
      let resume: (client: unknown) => void = () => {};
      createServiceClient.mockReturnValueOnce(new Promise((resolve) => (resume = resolve)));
      const started = Date.now();
      const answer = expect(notifyRotationDeleted(ORG, deleted([["gina", "supper"]]), inTime())).rejects.toThrow("Out of time");
      await vi.runAllTimersAsync();
      await answer;
      expect(Date.now() - started).toBeLessThan(55_000);
      resume(fakeClient(withAccounts(["gina"])).client);
      await vi.runAllTimersAsync();
      expect(send).not.toHaveBeenCalled();
      expect(h.pushed).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still emails, after the answer, a person whose push was refused late", async () => {
    vi.useFakeTimers();
    try {
      h.outcomes = { gina: "reached" };
      h.finish.mockImplementation(async () => [{ notice: h.pushed[0].notice, outcome: "gone" }]);
      createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina"])).client);
      const { result, followUp } = await notifyRotationDeleted(ORG, deleted([["gina", "supper"]]), inTime());
      expect(result).toEqual({ sent: 1, failed: 0 });
      vi.setSystemTime(Date.now() + 50_000);
      const after = followUp();
      await vi.runAllTimersAsync();
      await after;
      expect(sentTo()).toEqual(["gina@hillside.church"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads and sends nothing when there is nobody to tell", async () => {
    createServiceClient.mockClear();
    expect((await notifyRotationDeleted(ORG, deleted([]), inTime())).result).toEqual({ sent: 0, failed: 0 });
    expect(createServiceClient).not.toHaveBeenCalled();
  });
});

describe("push first", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "x" }, error: null });
  });

  it("pushes a moved supper to whoever's phone takes it and emails the rest, counting each person once", async () => {
    h.outcomes = { gina: "reached" };
    const { client, chains } = fakeClient(withAccounts(["gina", "partner", "mover"]));
    createServiceClient.mockResolvedValue(client);

    const { result } = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    // The person who moved it gets neither.
    expect(pushedTo()).toEqual(["gina", "partner"]);
    expect(sentTo()).toEqual(["partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 0 });
    expect(h.pushed[0]).toMatchObject({
      orgId: ORG,
      notice: { title: "Your supper moved", data: { kind: "supper_club", groupId: "g1" } },
    });
    expect(h.pushed[0].notice.body).toMatch(/^Now .+ \(was .+\)\. Please say again whether you're going\.$/);
    for (const chain of chains) expect(chain.orgIds, chain.table).toEqual([ORG]);
  });

  it("sends no push to a person who turned Supper club push off, is pending or has no account", async () => {
    h.outcomes = { gina: "reached", partner: "reached", pat: "reached", oscar: "reached" };
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina", "pat"], ["gina"])).client);

    const { result } = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(h.pushed).toEqual([]);
    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 0 });
  });

  it("pushes to a person with Supper club email off or no address, and counts a refused one as not told", async () => {
    h.outcomes = { oscar: "reached", gina: "refused" };
    const rows = withAccounts(["oscar", "gina"]);
    rows.profiles = rows.profiles.map((p) => (p.id === "gina" ? { ...p, email: null } : p));
    createServiceClient.mockResolvedValue(fakeClient(rows).client);

    const { result } = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(pushedTo()).toEqual(["gina", "oscar"]);
    expect(sentTo()).toEqual(["partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 1 });
  });

  it.each(["refused", "gone", "unknown", "no_phone"])("emails a person whose push answered %s, and never pushes again", async (outcome) => {
    h.outcomes = { gina: outcome };
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina"])).client);

    const { result } = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");

    expect(pushedTo()).toEqual(["gina"]);
    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 0 });
  });

  it("emails a person whose phone refused late, once the receipts are read", async () => {
    h.outcomes = { gina: "reached" };
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina"])).client);

    const { result, followUp } = await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");
    expect(sentTo()).toEqual(["partner@hillside.church"]);

    h.finish.mockResolvedValue([{ notice: h.pushed[0].notice, outcome: "gone" }]);
    vi.useFakeTimers();
    try {
      const done = followUp();
      await vi.runAllTimersAsync();
      await done;
    } finally {
      vi.useRealTimers();
    }
    expect(sentTo()).toEqual(["gina@hillside.church", "partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 0 });
    expect(pushedTo()).toEqual(["gina"]);
  });

  it("tells a person their next supper and its host when their table is published", async () => {
    h.outcomes = { gina: "reached" };
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina"])).client);

    const { result } = await notifyTablesPublished(ORG, "s1", ["gina"], new Date("2031-01-01T00:00:00.000Z"));

    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(h.pushed[0].notice.title).toBe("Supper Club: your table");
    expect(h.pushed[0].notice.body).toMatch(/^Your next supper is .+, hosted by mover and partner\.$/);
  });

  it("says only that the table changed when the person has no supper still to come", async () => {
    h.outcomes = { gina: "reached", wendy: "reached" };
    const rows = withAccounts(["gina", "wendy"]);
    createServiceClient.mockResolvedValue(fakeClient(rows).client);

    // Gina's only supper has started; Wendy left the table and has no supper at all.
    const { result } = await notifyTablesPublished(ORG, "s1", ["gina", "wendy"], new Date("2031-02-01T00:00:00.000Z"));

    expect(h.pushed.map(({ notice }) => [notice.profileId, notice.body]).sort()).toEqual([
      ["gina", "Your table changed."],
      ["wendy", "Your table changed."],
    ]);
    expect(result).toEqual({ sent: 2, failed: 0 });
  });

  it("sends no email to a person with no supper at all whose push did not go", async () => {
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["wendy"])).client);

    const { result } = await notifyTablesPublished(ORG, "s1", ["wendy"]);

    expect(send).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: 0, failed: 0 });
  });

  it("tells the people at a deleted date's suppers that it is off, and not the person deleting it", async () => {
    h.outcomes = { gina: "reached", mover: "reached" };
    createServiceClient.mockResolvedValue(fakeClient(withAccounts(["gina", "mover"])).client);

    const { result } = await (await prepareDateDeletedEmails(ORG, "rd1", "mover"))();

    expect(pushedTo()).toEqual(["gina"]);
    expect(h.pushed[0].notice.title).toBe("Your supper is off");
    expect(h.pushed[0].notice.body).toMatch(/^Supper Club: your supper on .+ is off\.$/);
    expect(sentTo()).toEqual(["partner@hillside.church"]);
    expect(result).toEqual({ sent: 2, failed: 0 });
  });

  it("pushes nothing for an ended rotation", async () => {
    h.outcomes = { gina: "reached" };
    const rows = withAccounts(["gina"]);
    rows.supper_rotations = rows.supper_rotations.map((r) => ({ ...r, status: "ended" }));
    createServiceClient.mockResolvedValue(fakeClient(rows).client);

    await notifySuppersMoved(ORG, [{ supperId: "d1", oldStartsAt: OLD }], "mover");
    await notifyTablesPublished(ORG, "s1", ["gina"]);
    await (await prepareDateDeletedEmails(ORG, "rd1", "mover"))();

    expect(h.pushed).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});
