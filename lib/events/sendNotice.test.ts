import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushNotice, PushOutcome, UndeliveredPush } from "@/supabase/functions/_shared/expo-push";
import type { Notice, NoticeReader } from "./noticeText";
import { sendNotice } from "./sendNotice";

vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

const reader = (id: string, more: Partial<NoticeReader> = {}): NoticeReader => ({
  profile_id: id, email: `${id}@example.test`, first_name: id, preferred_name: null, push_on: true, email_on: true,
  is_own: true, is_waiting: false, about: [],
  facts: { starts: "2027-01-10T23:00:00Z", was_starts: "2027-01-10T22:00:00Z", event_id: "e1", occurrence: "2027-01-10T23:00:00+00:00", asks: true }, ...more,
});

/** Each person's push outcome and email answer, and what was stored for them. */
function setUp(readers: NoticeReader[], pushes: Record<string, PushOutcome>, emails: Record<string, "sent" | "queued" | "failed"> = {}, more: Partial<Notice> = {}) {
  const state: Record<string, { push: string; email: string }> = Object.fromEntries(readers.map((r) => [r.profile_id, { push: "none", email: "none" }]));
  const steps: string[] = [];
  const notice: Notice = {
    action: "change", scope: "date", group_id: "g1", note: null, facts: { title: "Potluck", moved: false }, timezone: "America/New_York", author: null, readers, ...more,
  };
  const outbox: { data: Notice | null; error: unknown } = { data: notice, error: null };
  const failing = { mark: false };
  let finished: boolean | null = null;
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    if (args._org_id !== "org") throw new Error("unscoped");
    if (fn === "event_notice_outbox") return outbox;
    if (fn === "event_notice_finish") {
      finished = args._missed as boolean;
      return { error: null };
    }
    if (failing.mark) return { error: { code: "XX000" } };
    for (const id of args._profile_ids as string[]) {
      if (args._push) state[id].push = args._push as string;
      if (args._email) state[id].email = args._email as string;
    }
    steps.push(`mark ${args._push ?? args._email}`);
    return { data: 1, error: null };
  });
  let undelivered: UndeliveredPush[] = [];
  const pushed: PushNotice[] = [];
  const late = (outcomes: Record<string, UndeliveredPush["outcome"]>) => {
    undelivered = pushed.filter((n) => outcomes[n.profileId]).map((n) => ({ notice: n, outcome: outcomes[n.profileId] }));
  };
  const pushEach = vi.fn(async (_org: string, _toggle: unknown, notices: PushNotice[]) => {
    steps.push("push");
    pushed.push(...notices);
    return notices.map((n) => pushes[n.profileId]);
  });
  const email = vi.fn(async (_n: Notice, _id: string, r: NoticeReader) => {
    steps.push("email");
    const answer = emails[r.profile_id] ?? "sent";
    if (answer === "failed") return { error: { name: "application_error", message: "no", statusCode: 500 } as const };
    return answer === "queued" ? { error: null, queued: true as const } : { error: null };
  });
  const emailed = () => email.mock.calls.map(([, , r]) => r.profile_id);
  const clock = { ms: 0 };
  const run = () =>
    sendNotice({ rpc } as never, { orgId: "org", noticeId: "n1", eventId: "asked" }, {
      pusher: { pushEach, finish: async () => undelivered }, email: email as never,
      branding: async () => ({ orgName: "Church", replyTo: null, accent: "#000000", fromAddress: "a@b.test", baseUrl: "https://two42.example" }),
      now: () => clock.ms, sleep: async () => {}, answerByMs: 1000, stopByMs: 2000,
    });
  return { state, steps, outbox, failing, pushEach, pushed, email, emailed, late, clock, run, rpc, finished: () => finished };
}

beforeEach(() => vi.clearAllMocks());

describe("sendNotice", () => {
  it("emails only whom no push is known to have reached", async () => {
    const outcomes = { reached: "reached", none: "no_phone", refused: "refused", gone: "gone", unsent: "unsent", unsure: "unknown" } as const;
    const t = setUp(Object.keys(outcomes).map((id) => reader(id)), outcomes);
    expect((await t.run()).missed).toBe(false);
    expect(t.emailed()).toEqual(["none", "refused", "gone", "unsent", "unsure"]);
    expect(t.state).toEqual({
      reached: { push: "reached", email: "none" }, none: { push: "none", email: "sent" }, refused: { push: "refused", email: "sent" },
      gone: { push: "refused", email: "sent" }, unsent: { push: "refused", email: "sent" }, unsure: { push: "unsure", email: "sent" },
    });
    expect(t.pushEach).toHaveBeenCalledTimes(1);
    expect(t.finished()).toBe(false);
  });

  it("marks everyone before the push, so a run cut off there leaves them as maybe reached", async () => {
    const t = setUp([reader("a")], { a: "reached" });
    await t.run();
    expect(t.steps).toEqual(["mark unsure", "push", "mark reached"]);
  });

  it("goes by each person's own switches and address", async () => {
    const t = setUp(
      [reader("push_off", { push_on: false }), reader("email_off", { email_on: false }), reader("both_off", { push_on: false, email_on: false }), reader("no_address", { email: null }), reader("blank", { email: " " })],
      { email_off: "refused", no_address: "no_phone", blank: "reached" },
    );
    expect((await t.run()).missed).toBe(false);
    expect(t.pushed.map((n) => n.profileId)).toEqual(["email_off", "no_address", "blank"]);
    expect(t.emailed()).toEqual(["push_off"]);
    expect(t.state.both_off).toEqual({ push: "none", email: "none" });
  });

  it("is no failure when a push can't be confirmed and the email is off; they still count as told", async () => {
    const t = setUp([reader("a", { email_on: false })], { a: "unknown" });
    expect((await t.run()).missed).toBe(false);
    expect(t.state.a.push).toBe("unsure");
  });

  it("tells the host of an email that failed, and not of one that waits for the daily limit", async () => {
    const waits = setUp([reader("a")], { a: "no_phone" }, { a: "queued" });
    expect((await waits.run()).missed).toBe(false);
    expect(waits.state.a.email).toBe("queued");
    for (const push of ["no_phone", "refused", "unknown"] as const) {
      const fails = setUp([reader("a"), reader("b")], { a: push, b: "reached" }, { a: "failed" });
      expect((await fails.run()).missed).toBe(true);
      expect(fails.state.a.email).toBe("failed");
      expect(fails.finished()).toBe(true);
    }
  });

  it("goes on after one email throws, and stops at the deadline", async () => {
    const t = setUp(["a", "b", "c", "d", "e"].map((id) => reader(id, { push_on: false })), {});
    t.email.mockImplementationOnce(async () => { throw new Error("no"); });
    t.email.mockImplementationOnce(async () => { t.clock.ms = 5000; return { error: null }; });
    expect((await t.run()).missed).toBe(true);
    expect(t.state).toMatchObject({ a: { email: "failed" }, b: { email: "sent" }, c: { email: "failed" }, e: { email: "failed" } });
    expect(t.email).toHaveBeenCalledTimes(2);
  });

  it("emails whom the push service refuses later, once, and leaves the host's answer as it was", async () => {
    const t = setUp([reader("a"), reader("b", { email_on: false }), reader("c"), reader("d")], { a: "reached", b: "reached", c: "reached", d: "reached" }, { a: "failed" });
    const { missed, followUp } = await t.run();
    t.late({ a: "refused", b: "gone", c: "unknown" });
    await followUp();
    expect(missed).toBe(false);
    expect(t.emailed()).toEqual(["a", "c"]);
    expect(t.state).toEqual({ a: { push: "refused", email: "failed" }, b: { push: "refused", email: "none" }, c: { push: "unsure", email: "sent" }, d: { push: "reached", email: "none" } });
    expect(t.pushEach).toHaveBeenCalledTimes(1);
    expect(t.finished()).toBe(false);
  });

  it("doesn't push what it couldn't mark, and emails instead", async () => {
    const t = setUp([reader("a")], { a: "reached" });
    t.failing.mark = true;
    await t.run();
    expect(t.pushEach).not.toHaveBeenCalled();
    expect(t.emailed()).toEqual(["a"]);
  });

  it("emails everyone when the phones couldn't be read", async () => {
    const t = setUp([reader("a")], {});
    t.pushEach.mockRejectedValueOnce(new Error("no"));
    expect((await t.run()).missed).toBe(false);
    expect(t.state.a).toEqual({ push: "refused", email: "sent" });
  });

  it("opens the date it is about, on its new day", async () => {
    const t = setUp([reader("a"), reader("b", { facts: { event_id: "row", starts: "2027-01-10T23:00:00Z" } }), reader("c", { facts: { event_id: "e1", was_starts: "2027-01-10T23:00:00Z" } })], { a: "reached", b: "reached", c: "reached" });
    await t.run();
    expect(t.pushed.map((n) => n.data)).toEqual([
      { kind: "event_reminder", groupId: "g1", eventId: "e1", occurrence: "2027-01-10T23:00:00.000Z" },
      { kind: "event_reminder", groupId: "g1", eventId: "row" },
      { kind: "event_reminder", groupId: "g1", eventId: "e1" },
    ]);
  });

  it("after a delete opens what is gone", async () => {
    const facts = { starts: "2027-01-10T23:00:00Z" };
    const whole = setUp([reader("a", { facts })], { a: "reached" }, {}, { action: "delete", scope: "series" });
    await whole.run();
    expect(whole.pushed[0].data).toEqual({ kind: "event_reminder", groupId: "g1", eventId: "asked" });
    const one = setUp([reader("a", { facts })], { a: "reached" }, {}, { action: "delete", scope: "date" });
    await one.run();
    expect(one.pushed[0].data).toMatchObject({ eventId: "asked", occurrence: "2027-01-10T23:00:00.000Z" });
  });

  it("sends nothing that is sent already, and reports a list it couldn't read", async () => {
    const t = setUp([reader("a")], { a: "reached" });
    t.outbox.data = null;
    expect((await t.run()).missed).toBe(false);
    t.outbox.error = { code: "XX000" };
    expect((await t.run()).missed).toBe(true);
    expect(t.pushEach).not.toHaveBeenCalled();
    expect(t.email).not.toHaveBeenCalled();
  });
});
