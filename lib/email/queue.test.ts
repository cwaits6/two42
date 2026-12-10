import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
const from = vi.fn(() => ({ insert }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: async () => ({ from }) }));
vi.mock("@/lib/log", () => ({ logError: () => {} }));

const { queueForNextReset, QUEUED_EMAIL_EXPIRY_MS } = await import("@/lib/email/queue");

const NOW = new Date("2026-12-08T15:00:00Z");
const PAYLOAD = { from: "Hillside <a@b.test>", to: "ann@example.test", replyTo: "lead@b.test", subject: "Hi", html: "<p>Hi</p>" };

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  from.mockClear();
});

describe("queueForNextReset", () => {
  it("keeps the email for the next 00:00 UTC in its church, as Resend's REST API spells it", async () => {
    await expect(queueForNextReset(PAYLOAD, { orgId: "org-1", profileId: "p1" }, NOW)).resolves.toBe(true);
    expect(from).toHaveBeenCalledWith("queued_emails");
    expect(insert.mock.calls[0][0]).toEqual({
      org_id: "org-1",
      profile_id: "p1",
      payload: { from: "Hillside <a@b.test>", to: "ann@example.test", subject: "Hi", html: "<p>Hi</p>", reply_to: "lead@b.test" },
      idempotency_key: expect.stringMatching(/^queued\//),
      send_after: "2026-12-09T00:00:00.000Z",
      expires_at: new Date(NOW.getTime() + QUEUED_EMAIL_EXPIRY_MS).toISOString(),
    });
  });

  it("keeps an email to someone without a profile, with its attachments in base64", async () => {
    await queueForNextReset(
      { ...PAYLOAD, attachments: [{ filename: "a.ics", content: Buffer.from("BEGIN") }, { filename: "b.ics", content: "QkVHSU4=" }] },
      { orgId: "org-1" },
      NOW,
    );
    const row = insert.mock.calls[0][0];
    expect(row.profile_id).toBeNull();
    expect(row.payload.attachments).toEqual([
      { filename: "a.ics", content: "QkVHSU4=" },
      { filename: "b.ics", content: "QkVHSU4=" },
    ]);
  });

  it("keeps the email's own headers, so a kept serving email can still be unsubscribed from", async () => {
    const headers = {
      "List-Unsubscribe": "<https://two42.io/api/serving/unsubscribe?token=t>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    };
    await queueForNextReset({ ...PAYLOAD, headers }, { orgId: "org-1" }, NOW);
    expect(insert.mock.calls[0][0].payload.headers).toEqual(headers);
  });

  it("lapses at the caller's expiry when that comes first", async () => {
    await queueForNextReset(PAYLOAD, { orgId: "org-1", expiresAt: new Date("2026-12-10T05:00:00Z") }, NOW);
    expect(insert.mock.calls[0][0].expires_at).toBe("2026-12-10T05:00:00.000Z");
  });

  it("keeps nothing that would lapse before the reset", async () => {
    await expect(
      queueForNextReset(PAYLOAD, { orgId: "org-1", expiresAt: new Date("2026-12-08T23:59:59Z") }, NOW),
    ).resolves.toBe(false);
    expect(insert).not.toHaveBeenCalled();
  });

  it("answers false when the insert fails", async () => {
    insert.mockResolvedValue({ error: { message: "nope" } });
    await expect(queueForNextReset(PAYLOAD, { orgId: "org-1" }, NOW)).resolves.toBe(false);
  });
});
