import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
const from = vi.fn(() => ({ insert }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: async () => ({ from }) }));
vi.mock("@/lib/log", () => ({ logError: () => {} }));

const { isQuotaRefusal, queueForNextReset, QUEUED_EMAIL_EXPIRY_MS } = await import("@/lib/email/queue");

const NOW = new Date("2026-12-08T15:00:00Z");
const EMAIL = {
  profileId: "p1",
  payload: { from: "Hillside <a@b.test>", to: "ann@example.test", replyTo: "lead@b.test", subject: "Hi", html: "<p>Hi</p>" },
};

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  from.mockClear();
});

describe("isQuotaRefusal", () => {
  it("is true only for Resend's daily and monthly quota", () => {
    expect(isQuotaRefusal({ name: "daily_quota_exceeded", message: "", statusCode: 429 } as never)).toBe(true);
    expect(isQuotaRefusal({ name: "monthly_quota_exceeded", message: "", statusCode: 429 } as never)).toBe(true);
    expect(isQuotaRefusal({ name: "rate_limit_exceeded", message: "", statusCode: 429 } as never)).toBe(false);
    expect(isQuotaRefusal(null)).toBe(false);
  });
});

describe("queueForNextReset", () => {
  it("keeps each email for the next 00:00 UTC in the church, as Resend's REST API spells it", async () => {
    await expect(queueForNextReset("org-1", [EMAIL], { now: NOW })).resolves.toBe(1);
    expect(from).toHaveBeenCalledWith("queued_emails");
    const [rows] = insert.mock.calls[0];
    expect(rows).toEqual([
      {
        org_id: "org-1",
        profile_id: "p1",
        payload: { from: "Hillside <a@b.test>", to: "ann@example.test", subject: "Hi", html: "<p>Hi</p>", reply_to: "lead@b.test" },
        idempotency_key: expect.stringMatching(/^queued\//),
        send_after: "2026-12-09T00:00:00.000Z",
        expires_at: new Date(NOW.getTime() + QUEUED_EMAIL_EXPIRY_MS).toISOString(),
      },
    ]);
  });

  it("keeps nothing that would lapse before the reset", async () => {
    await expect(
      queueForNextReset("org-1", [EMAIL], { now: NOW, expiresAt: new Date("2026-12-08T23:59:59Z") }),
    ).resolves.toBe(0);
    expect(insert).not.toHaveBeenCalled();
  });

  it("answers 0 when the insert fails", async () => {
    insert.mockResolvedValue({ error: { message: "nope" } });
    await expect(queueForNextReset("org-1", [EMAIL], { now: NOW })).resolves.toBe(0);
  });
});
