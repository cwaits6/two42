import { describe, expect, it, vi } from "vitest";
import { OUT_OF_TIME, queueUnder, sendEmail } from "@/lib/email/send";
import { MAX_SEND_ATTEMPTS } from "@/supabase/functions/_shared/rate-limit";

const PAYLOAD = { from: "Hillside <noreply@hillside.example>", to: "ann@hillside.church", subject: "Hi", html: "<p>Hi</p>" };

type Answer = { data: { id: string } | null; error: { name: string; statusCode: number | null; message: string } | null; headers: Record<string, string> | null };

const SENT: Answer = { data: { id: "e1" }, error: null, headers: null };
const RATE_LIMITED = (retryAfter?: string): Answer => ({
  data: null,
  error: { name: "rate_limit_exceeded", statusCode: 429, message: "Too many requests" },
  headers: retryAfter === undefined ? {} : { "retry-after": retryAfter },
});
const QUOTA = (name: string): Answer => ({ data: null, error: { name, statusCode: 429, message: "Quota" }, headers: { "retry-after": "1" } });

function resendAnswering(...answers: Answer[]) {
  const send = vi.fn<(payload: unknown, options: unknown) => Promise<Answer>>(() => Promise.resolve(answers.shift() ?? SENT));
  const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());
  return { emails: { send } as never, send, sleep };
}

describe("sendEmail", () => {
  it("sends once when Resend accepts it", async () => {
    const r = resendAnswering(SENT);
    expect(await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } })).toEqual({ error: null });
    expect(r.send).toHaveBeenCalledTimes(1);
    expect(r.sleep).not.toHaveBeenCalled();
  });

  it("waits the stated time after a rate limit and sends the same request again under the same key", async () => {
    const r = resendAnswering(RATE_LIMITED("2"), SENT);
    expect(await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } })).toEqual({ error: null });
    expect(r.sleep).toHaveBeenCalledExactlyOnceWith(2000);
    expect(r.send).toHaveBeenCalledTimes(2);
    const [first, second] = r.send.mock.calls;
    expect(second[0]).toBe(first[0]);
    expect((first[1] as { idempotencyKey: string }).idempotencyKey).toEqual(expect.any(String));
    expect(second[1]).toEqual(first[1]);
  });

  it("uses the caller's key, so two sends of one email go out once", async () => {
    const r = resendAnswering(SENT);
    await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 }, idempotencyKey: "message-report/r1" });
    expect(r.send.mock.calls[0][1]).toEqual({ idempotencyKey: "message-report/r1" });
  });

  it("gives each email its own key", async () => {
    const r = resendAnswering(SENT, SENT);
    await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } });
    await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } });
    expect(r.send.mock.calls[0][1]).not.toEqual(r.send.mock.calls[1][1]);
  });

  it("stops after a bounded number of tries and answers the rate limit", async () => {
    const r = resendAnswering(...Array.from({ length: MAX_SEND_ATTEMPTS + 2 }, () => RATE_LIMITED("1")));
    const { error } = await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } });
    expect(error?.name).toBe("rate_limit_exceeded");
    expect(r.send).toHaveBeenCalledTimes(MAX_SEND_ATTEMPTS);
    expect(r.sleep).toHaveBeenCalledTimes(MAX_SEND_ATTEMPTS - 1);
  });

  it.each(["daily_quota_exceeded", "monthly_quota_exceeded"])("does not retry a %s", async (name) => {
    const r = resendAnswering(QUOTA(name));
    const { error } = await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } });
    expect(error?.name).toBe(name);
    expect(r.send).toHaveBeenCalledTimes(1);
    expect(r.sleep).not.toHaveBeenCalled();
  });

  it("does not retry any other refusal", async () => {
    const r = resendAnswering({ data: null, error: { name: "validation_error", statusCode: 422, message: "Bad" }, headers: null });
    expect((await sendEmail(PAYLOAD, { emails: r.emails, sleep: r.sleep, gate: { until: 0 } })).error?.name).toBe("validation_error");
    expect(r.send).toHaveBeenCalledTimes(1);
  });
});

describe("sendEmail inside a request", () => {
  const now = () => new Date(0);

  it("takes no wait that would run past the time left", async () => {
    const sleep = vi.fn(async () => {});
    const send = vi.fn(async () => RATE_LIMITED("5"));
    const { error } = await sendEmail(PAYLOAD, { emails: { send } as never, sleep, now, until: 4000 });
    expect(error?.statusCode).toBe(429);
    expect(send).toHaveBeenCalledOnce();
    expect(sleep).not.toHaveBeenCalled();
  });

  it("stops waiting for an answer when the time is up", async () => {
    const send = vi.fn(() => new Promise<never>(() => {}));
    expect(await sendEmail(PAYLOAD, { emails: { send } as never, now, until: 5 })).toEqual({ error: OUT_OF_TIME });
  });
});

describe("sendEmail over Resend's quota", () => {
  const NOW = new Date("2026-12-08T15:00:00Z");

  it("keeps the email for after the reset and answers it kept", async () => {
    const r = resendAnswering(QUOTA("daily_quota_exceeded"));
    const keep = vi.fn(async () => true);
    const gate = { until: 0 };
    const result = await sendEmail(PAYLOAD, {
      emails: r.emails,
      sleep: r.sleep,
      now: () => NOW,
      keep,
      gate,
      queue: { orgId: "org-1", profileId: "p1" },
    });
    expect(result).toEqual({ error: null, queued: true });
    expect(keep).toHaveBeenCalledExactlyOnceWith(PAYLOAD, { orgId: "org-1", profileId: "p1" }, NOW);
    expect(gate.until).toBe(Date.parse("2026-12-09T00:00:00Z"));
  });

  it("keeps later emails without asking Resend until the reset", async () => {
    const r = resendAnswering(SENT);
    const keep = vi.fn(async () => true);
    const gate = { until: Date.parse("2026-12-09T00:00:00Z") };
    const opts = { emails: r.emails, sleep: r.sleep, keep, gate, queue: { orgId: "org-1" } };
    expect(await sendEmail(PAYLOAD, { ...opts, now: () => NOW })).toEqual({ error: null, queued: true });
    expect(r.send).not.toHaveBeenCalled();
    expect(await sendEmail(PAYLOAD, { ...opts, now: () => new Date("2026-12-09T00:00:01Z") })).toEqual({ error: null });
    expect(r.send).toHaveBeenCalledTimes(1);
  });

  it("answers the quota refusal when the email could not be kept, or has nowhere to be kept", async () => {
    const r = resendAnswering(QUOTA("monthly_quota_exceeded"), QUOTA("monthly_quota_exceeded"));
    const keep = vi.fn(async () => false);
    const base = { emails: r.emails, sleep: r.sleep, now: () => NOW, keep };
    expect((await sendEmail(PAYLOAD, { ...base, gate: { until: 0 }, queue: { orgId: "org-1" } })).error?.name).toBe(
      "monthly_quota_exceeded",
    );
    expect((await sendEmail(PAYLOAD, { ...base, gate: { until: 0 } })).error?.name).toBe("monthly_quota_exceeded");
    expect(keep).toHaveBeenCalledTimes(1);
  });
});

describe("queueUnder", () => {
  it("queues under the branding's org, or nowhere when none resolved", () => {
    expect(queueUnder({ orgId: "org-1" }, { profileId: "p1" })).toEqual({ queue: { orgId: "org-1", profileId: "p1" } });
    expect(queueUnder({})).toEqual({});
  });
});
