import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StartedMessage } from "./sendMessage";

// The rules of event_message_mark() and event_message_finish(), over a map of
// each reader's state; event_host_messages_suite.sql proves the functions.
interface Person {
  reader_id: string;
  email: string | null;
  can_push: boolean;
  can_email: boolean;
  first_name: string | null;
  preferred_name: string | null;
  is_own: boolean;
  about_names: (string | null)[];
  /** The phones found when the push goes out; one named for the reader when left out. */
  phones?: string[];
}
let readers: Person[];
let states: Map<string, string>;
let phonesFail: boolean;
let marksFail: boolean;
/** The states that can't be recorded, and how many more writes of each fail. */
let failing: Map<string, number>;
let stored: { created_at: string; finished_at: string | null; people: number | null; waiting: number | null; missed: number | null } | null;
let finishes: number;
let orgs: Set<unknown>;

const page = <T,>(rows: T[]) => {
  const chain = {
    order: () => chain,
    range: async (from: number) => ({ data: rows.slice(from), error: null }),
  };
  return chain;
};

const service = {
  rpc: (fn: string, args: Record<string, unknown>) => {
    orgs.add(args._org_id);
    if (fn === "event_message_outbox") return page(readers);
    if (fn === "event_message_mark") {
      const left = failing.get(args._state as string) ?? 0;
      if (left > 0) failing.set(args._state as string, left - 1);
      if (marksFail || left > 0) return Promise.resolve({ error: { code: "57014" } });
      for (const id of args._reader_ids as string[]) states.set(id, args._state as string);
      return Promise.resolve({ error: null });
    }
    finishes++;
    const all = [...states.values()].map((s) => (s === "pushing" ? "unconfirmed" : s === "due" ? "failed" : s));
    const count = (...wanted: string[]) => all.filter((s) => wanted.includes(s)).length;
    const people = count("pushed", "emailed", "queued");
    return Promise.resolve({
      data: [{ is_sent: people + count("unconfirmed") > 0, people, waiting: count("queued"), missed: count("failed", "unconfirmed") }],
      error: null,
    });
  },
  from: (table: string) => {
    let after = false;
    let deleted = false;
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      delete: () => {
        deleted = true;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return chain;
      },
      in: () => chain,
      gt: () => {
        after = true;
        return chain;
      },
      order: () => chain,
      limit: async () => {
        if (phonesFail) return { data: null, error: { message: "down" } };
        const rows = readers
          .filter((r) => r.can_push)
          .flatMap((r) => (r.phones ?? [r.reader_id]).map((phone) => ({ id: phone, profile_id: r.reader_id, expo_push_token: `t-${phone}` })));
        return { data: after ? [] : rows, error: null };
      },
      maybeSingle: async () => ({ data: stored, error: null }),
      then: (resolve: (r: unknown) => unknown) => resolve({ data: deleted ? [] : null, error: null }),
    };
    if (table === "push_devices" || table === "event_messages") return chain;
    throw new Error(`unexpected table ${table}`);
  },
};
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: async () => service }));
vi.mock("@/lib/email/identity", async (original) => ({
  ...(await original<typeof import("@/lib/email/identity")>()),
  resolveEmailBranding: async (orgId: string) => ({
    orgId,
    orgName: "Hillside",
    accent: "#B85C38",
    replyTo: "office@hillside.church",
    fromAddress: "noreply@two42.example",
    baseUrl: "https://two42.example",
  }),
}));
vi.mock("@/lib/time/orgZone", () => ({ orgTimeZoneById: async () => "America/New_York" }));
const logError = vi.fn();
vi.mock("@/lib/log", async (original) => ({ ...(await original<typeof import("@/lib/log")>()), logError }));

const { hostMessageResult, sendHostMessage } = await import("./sendMessage");

const NOW = Date.parse("2027-01-08T12:00:00Z");
const STARTED: StartedMessage = {
  orgId: "org-1",
  messageId: "m1",
  groupId: "g1",
  eventId: "s1",
  occurrence: "2027-01-10T15:00:00.000Z",
  title: "Potluck",
  startsAt: "2027-01-10T15:00:00Z",
  endsAt: "2027-01-10T17:00:00Z",
  replyTo: "leah@hillside.church",
  host: "Leah Park",
  message: "Bring a chair.\nDoors open at 9.",
};

const reader = (reader_id: string, over: Partial<Person> = {}): Person => ({
  reader_id,
  email: `${reader_id}@hillside.church`,
  can_push: false,
  can_email: true,
  first_name: reader_id,
  preferred_name: null,
  is_own: true,
  about_names: [],
  ...over,
});

type PushAnswer = "ok" | "refused" | "gone" | "unknown" | "unsent";
interface World {
  /** By phone, as `receipts`. */
  pushes?: Record<string, PushAnswer>;
  receipts?: Record<string, "ok" | "refused">;
  email?: (to: string) => { name: string; statusCode: number; message: string } | null;
  quota?: boolean;
  deadline?: number;
  now?: () => number;
  started?: Partial<StartedMessage>;
}

/** One send: what went out, and what it answered. */
async function run(people: Person[], world: World = {}) {
  readers = people;
  states = new Map(people.map((r) => [r.reader_id, "due"]));
  const pushed: { to: string; title: string; body: string; data: unknown }[] = [];
  const emailed: { to: string; subject: string; html: string; replyTo: string }[] = [];
  const keys: string[] = [];
  const kept: { profileId?: string | null; orgId: string; expiresAt?: Date }[] = [];
  const answerOf = (to: string) => world.pushes?.[to.slice(2)] ?? "ok";
  const fetchStub = vi.fn(async (url: string, init: { body: string }) => {
    if (url.includes("getReceipts")) {
      const { ids } = JSON.parse(init.body) as { ids: string[] };
      const receipt = (id: string) =>
        world.receipts?.[id] === "refused" ? { status: "error", details: { error: "MessageRateExceeded" } } : { status: "ok" };
      return Response.json({ data: Object.fromEntries(ids.map((id) => [id, receipt(id)])) });
    }
    const messages = JSON.parse(init.body) as (typeof pushed)[number][];
    pushed.push(...messages);
    if (messages.some((m) => answerOf(m.to) === "unsent")) return new Response(null, { status: 503 });
    if (messages.every((m) => answerOf(m.to) === "unknown")) throw new Error("timed out");
    return Response.json({
      data: messages.map((m) => {
        const answer = answerOf(m.to);
        if (answer === "ok") return { status: "ok", id: m.to.slice(2) };
        if (answer === "unknown") return {};
        return { status: "error", details: { error: answer === "gone" ? "DeviceNotRegistered" : "MessageTooBig" } };
      }),
    });
  });
  const result = await sendHostMessage(
    { ...STARTED, ...world.started },
    {
      deadline: world.deadline ?? NOW + 50_000,
      now: world.now ?? (() => NOW),
      fetch: fetchStub as unknown as typeof fetch,
      email: {
        now: () => new Date(NOW),
        gate: { until: world.quota ? NOW + 3_600_000 : 0 },
        keep: async (_payload, target) => {
          // As queueForNextReset(): an email that lapses before the reset can't wait.
          if (target.expiresAt && target.expiresAt.getTime() <= NOW + 3_600_000) return false;
          kept.push(target);
          return true;
        },
        emails: {
          send: async (payload: (typeof emailed)[number], options: { idempotencyKey: string }) => {
            const error = world.email?.(payload.to) ?? null;
            if (!error) {
              emailed.push(payload);
              keys.push(options.idempotencyKey);
            }
            return { data: error ? null : { id: "x" }, error, headers: {} };
          },
        } as never,
      },
    },
  );
  return {
    result,
    emailed,
    kept,
    keys,
    pushed,
    pushedTo: pushed.map((p) => p.to.slice(2)),
    emailedTo: emailed.map((e) => e.to.split("@")[0]),
    state: (id: string) => states.get(id),
  };
}

const refuse = () => ({ name: "validation_error", statusCode: 422, message: "no" });

beforeEach(() => {
  phonesFail = false;
  marksFail = false;
  failing = new Map();
  finishes = 0;
  stored = null;
  orgs = new Set();
  logError.mockClear();
});

describe("push first", () => {
  it("sends a push and no email to someone it reaches, and an email to someone with no phone", async () => {
    const sent = await run([reader("ann", { can_push: true }), reader("ben")]);
    expect(sent.pushedTo).toEqual(["ann"]);
    expect(sent.emailedTo).toEqual(["ben"]);
    expect(sent.result).toEqual({ sent: 2, waiting: 0, missed: 0 });
    expect([sent.state("ann"), sent.state("ben")]).toEqual(["pushed", "emailed"]);
    expect([...orgs]).toEqual(["org-1"]);
  });

  it.each(["refused", "gone"] as const)("emails someone whose every phone is %s, once", async (answer) => {
    const sent = await run([reader("ann", { can_push: true })], { pushes: { ann: answer } });
    expect(sent.emailedTo).toEqual(["ann"]);
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 0 });
  });

  it("counts that person as missed with their Email switch off", async () => {
    const sent = await run([reader("ann", { can_push: true, can_email: false }), reader("ben")], { pushes: { ann: "refused" } });
    expect(sent.emailedTo).toEqual(["ben"]);
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 1 });
    expect(sent.state("ann")).toBe("due");
  });

  it("emails someone whose push can't be confirmed, and never pushes again", async () => {
    const sent = await run([reader("ann", { can_push: true })], { pushes: { ann: "unknown" } });
    expect(sent.pushedTo).toEqual(["ann"]);
    expect(sent.emailedTo).toEqual(["ann"]);
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 0 });
  });

  it("keeps the message for someone with only a push in doubt: 0 people, 1 missed", async () => {
    const off = await run([reader("ann", { can_push: true, can_email: false })], { pushes: { ann: "unknown" } });
    expect(off.result).toEqual({ sent: 0, waiting: 0, missed: 1 });
    expect(off.state("ann")).toBe("pushing");
    const refused = await run([reader("ann", { can_push: true })], { pushes: { ann: "unknown" }, email: refuse });
    expect(refused.result).toEqual({ sent: 0, waiting: 0, missed: 1 });
    expect(refused.state("ann")).toBe("pushing");
  });

  it("emails someone whose push is refused in its receipt", async () => {
    const sent = await run([reader("ann", { can_push: true }), reader("ben", { can_push: true })], { receipts: { ann: "refused" } });
    expect(sent.emailedTo).toEqual(["ann"]);
    expect(sent.result).toEqual({ sent: 2, waiting: 0, missed: 0 });
    expect([sent.state("ann"), sent.state("ben")]).toEqual(["emailed", "pushed"]);
  });

  it("emails someone whose push was never taken, or whose phone went away before it", async () => {
    const unsent = await run([reader("ann", { can_push: true })], { pushes: { ann: "unsent" } });
    expect([unsent.emailedTo, unsent.result]).toEqual([["ann"], { sent: 1, waiting: 0, missed: 0 }]);
    const noPhone = await run([reader("ann", { can_push: true, phones: [] })]);
    expect([noPhone.pushedTo, noPhone.emailedTo, noPhone.result]).toEqual([[], ["ann"], { sent: 1, waiting: 0, missed: 0 }]);
  });

  it("emails someone once when a receipt refuses one phone and the other is in doubt", async () => {
    const world: World = { pushes: { tablet: "unknown" }, receipts: { phone: "refused" } };
    const ann = { can_push: true, phones: ["phone", "tablet"] };
    const sent = await run([reader("ann", ann)], world);
    expect(sent.pushedTo).toEqual(["phone", "tablet"]);
    expect(sent.emailedTo).toEqual(["ann"]);
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 0 });
    const off = await run([reader("ann", { ...ann, can_email: false })], world);
    expect([off.emailedTo, off.state("ann"), off.result]).toEqual([[], "pushing", { sent: 0, waiting: 0, missed: 1 }]);
  });

  it("sends both only after a push in doubt, whatever the push service answers", async () => {
    const answers: PushAnswer[] = ["ok", "refused", "gone", "unknown"];
    const sent = await run(answers.map((a) => reader(a, { can_push: true })), { pushes: Object.fromEntries(answers.map((a) => [a, a])) });
    expect(sent.pushedTo).toEqual(answers);
    expect(sent.emailedTo.sort()).toEqual(["gone", "refused", "unknown"]);
  });

  it("goes to email when the phones can't be read, or the pushes can't be recorded first", async () => {
    phonesFail = true;
    const unread = await run([reader("ann", { can_push: true })]);
    expect([unread.pushedTo, unread.emailedTo]).toEqual([[], ["ann"]]);
    phonesFail = false;
    // Both tries of the write before the push.
    failing = new Map([["pushing", 2]]);
    const unmarked = await run([reader("ann", { can_push: true })]);
    expect([unmarked.pushedTo, unmarked.emailedTo]).toEqual([[], ["ann"]]);
  });
});

describe("what goes out", () => {
  it("carries the start in the push and the date it is about", async () => {
    const { pushed } = await run([reader("ann", { can_push: true, about_names: ["Sam"] })]);
    expect(pushed[0]).toMatchObject({
      title: "Potluck",
      body: "Leah Park, for you and Sam: Bring a chair. Doors open at 9.",
      data: { kind: "event_reminder", groupId: "g1", eventId: "s1", occurrence: "2027-01-10T15:00:00.000Z", messageId: "m1" },
    });
  });

  it("carries the whole message in an email to one reader, answered to the host", async () => {
    const { emailed, keys } = await run([reader("ben", { is_own: false, about_names: ["Sam"] }), reader("cal")]);
    const [ben] = emailed;
    expect(ben).toMatchObject({
      to: "ben@hillside.church",
      replyTo: "leah@hillside.church",
      subject: "Potluck, Sunday, January 10: a message from Leah Park",
    });
    expect(ben.html).toContain("Bring a chair.<br />Doors open at 9.");
    expect(ben.html).toContain("This is for Sam.");
    expect(ben.html).toContain("https://two42.example/g/g1/calendar/s1?occurrence=2027-01-10T15%3A00%3A00.000Z&amp;message=m1");
    expect(ben.html).not.toContain("cal@");
    expect(keys).toEqual(["event-message/m1/ben", "event-message/m1/cal"]);
  });
});

describe("the daily limit", () => {
  it("pushes now, and keeps the emails of the rest until the date ends", async () => {
    const sent = await run([reader("ann", { can_push: true }), reader("ben")], { quota: true });
    expect(sent.pushedTo).toEqual(["ann"]);
    expect(sent.emailedTo).toEqual([]);
    expect(sent.kept).toEqual([{ orgId: "org-1", profileId: "ben", expiresAt: new Date(STARTED.endsAt) }]);
    expect(sent.result).toEqual({ sent: 2, waiting: 1, missed: 0 });
  });

  it("misses someone whose email can't go before the date ends", async () => {
    const sent = await run([reader("ann", { can_push: true }), reader("ben")], {
      quota: true,
      started: { endsAt: new Date(NOW + 60_000).toISOString() },
    });
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 1 });
  });

  it("lets an email sent after the date ended wait like any other", async () => {
    const sent = await run([reader("ben")], { quota: true, started: { endsAt: new Date(NOW - 60_000).toISOString() } });
    expect(sent.kept).toEqual([{ orgId: "org-1", profileId: "ben", expiresAt: undefined }]);
  });
});

describe("a send that does not go well", () => {
  it("answers nothing when it failed for everyone", async () => {
    expect((await run([reader("ann"), reader("ben")], { email: refuse })).result).toBeNull();
  });

  it("counts the people whose email failed", async () => {
    const sent = await run([reader("ann"), reader("ben")], { email: (to) => (to.startsWith("ann") ? refuse() : null) });
    expect(sent.result).toEqual({ sent: 1, waiting: 0, missed: 1 });
  });

  it("keeps the message when an email went out and could not be recorded", async () => {
    failing = new Map([["emailed", 2]]);
    const sent = await run([reader("ann")]);
    expect(sent.emailedTo).toEqual(["ann"]);
    expect(sent.state("ann")).toBe("pushing");
    expect(sent.result).toEqual({ sent: 0, waiting: 0, missed: 1 });
  });

  it("emails nobody whose attempt can't be recorded first", async () => {
    marksFail = true;
    const sent = await run([reader("ann")]);
    expect([sent.emailedTo, sent.result]).toEqual([[], null]);
  });

  it("stops at the deadline, and counts who was not handled", async () => {
    let clock = NOW;
    const people = Array.from({ length: 10 }, (_, i) => reader(`p${i}`));
    const sent = await run(people, { now: () => (clock += 1000), deadline: NOW + 8000 });
    expect(sent.emailed.length).toBeLessThan(10);
    expect(sent.result).toEqual({ sent: sent.emailed.length, waiting: 0, missed: 10 - sent.emailed.length });
  });

  it("logs no name, address or text", async () => {
    await run([reader("ann")], { email: refuse });
    expect(JSON.stringify(logError.mock.calls)).not.toMatch(/hillside|Leah|chair/);
  });
});

describe("a repeated request", () => {
  const RUN = { deadline: NOW + 50_000, now: () => NOW };
  const DONE = { finished_at: "2027-01-08T11:59:59Z", people: 3, waiting: 1, missed: 0 };
  const running = (created: number) => ({ created_at: new Date(created).toISOString(), finished_at: null, people: null, waiting: null, missed: null });

  it("waits for the first send and answers its numbers", async () => {
    stored = running(NOW - 1000);
    const wait = vi.fn(async () => {
      stored = { ...stored!, ...DONE };
    });
    expect(await hostMessageResult("org-1", "m1", { ...RUN, wait })).toEqual({ sent: 3, waiting: 1, missed: 0 });
    expect(wait).toHaveBeenCalledOnce();
    expect(finishes).toBe(0);
  });

  it("answers nothing for a send that failed and is gone, or is still running at the deadline", async () => {
    expect(await hostMessageResult("org-1", "m1", RUN)).toBeNull();
    stored = running(NOW - 1000);
    expect(await hostMessageResult("org-1", "m1", { ...RUN, deadline: NOW + 500 })).toBeNull();
  });

  it("ends a send that was cut off", async () => {
    states = new Map([["ann", "pushed"], ["ben", "due"]]);
    stored = running(NOW - 3 * 60_000);
    expect(await hostMessageResult("org-1", "m1", RUN)).toEqual({ sent: 1, waiting: 0, missed: 1 });
    expect(finishes).toBe(1);
  });
});
