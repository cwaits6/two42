// Unit tests for the per-org From: address wiring at the serving-signup
// email send sites. Same shape as resend.test.ts: mock
// the `resend` package, pass an explicit `branding` object so
// resolveEmailBranding() (and its Supabase calls) never run.

import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn().mockResolvedValue({ data: { id: "test" }, error: null });
vi.mock("resend", () => ({
  // A regular function, not an arrow: sendEmail() calls `new Resend(...)`,
  // and an arrow-function mock implementation has no [[Construct]] to invoke.
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send } };
  }),
}));

const {
  sendServingAssignedEmail,
  sendServingConfirmationEmail,
  sendServingCancelNoticeEmail,
  sendServingBroadcastEmail,
} = await import("@/lib/email/serving");

const BRANDING = {
  orgName: "Grace Fellowship",
  replyTo: null,
  accent: "#B85C38",
  // Distinctive — never equals the platform default, so a call site that
  // reverts to PLATFORM_ADDRESS (or never wired b.fromAddress in) fails loud.
  fromAddress: "noreply@grace.church",
  baseUrl: "https://grace.church",
};

describe("send call sites use the resolved branding.fromAddress", () => {
  beforeEach(() => {
    send.mockClear();
  });

  it("sendServingConfirmationEmail sends from the resolved branding.fromAddress", async () => {
    await sendServingConfirmationEmail({
      to: "a@b.org",
      name: "Jane",
      teamName: "Welcome Team",
      serviceDate: "2026-09-06",
      attendeesLabel: "Jane",
      cancelUrl: "https://x/cancel",
      icsContent: "BEGIN:VCALENDAR\nEND:VCALENDAR",
      branding: BRANDING,
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "Grace Fellowship <noreply@grace.church>" }),
      { idempotencyKey: expect.any(String) },
    );
  });

  it("sendServingCancelNoticeEmail sends from the resolved branding.fromAddress", async () => {
    await sendServingCancelNoticeEmail({
      to: "leader@b.org",
      leaderName: "Pat",
      memberLabel: "Jane",
      teamName: "Welcome Team",
      serviceDate: "2026-09-06",
      servingUrl: "https://x/serving",
      branding: BRANDING,
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "Grace Fellowship <noreply@grace.church>" }),
      { idempotencyKey: expect.any(String) },
    );
  });

  it("sendServingBroadcastEmail sends from the resolved branding.fromAddress", async () => {
    await sendServingBroadcastEmail({
      to: "a@b.org",
      name: "Jane",
      teamName: "Welcome Team",
      fromName: "Pat",
      openDates: [{ date: "2026-09-06", url: "https://x/signup" }],
      scheduleUrl: "https://grace.church/g/g1/serving/t1",
      branding: BRANDING,
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "Grace Fellowship <noreply@grace.church>" }),
      { idempotencyKey: expect.any(String) },
    );
  });
});

// ── The schedule link goes to the team's own page, the one page that lists it ─

describe("sendServingBroadcastEmail links to the team's schedule", () => {
  beforeEach(() => {
    send.mockClear();
  });

  it("uses the schedule url it is given, labelled for the action", async () => {
    await sendServingBroadcastEmail({
      to: "a@b.org",
      name: "Jane",
      teamName: "Welcome Team",
      fromName: "Pat",
      openDates: [{ date: "2026-09-06", url: "https://x/signup" }],
      scheduleUrl: "https://grace.church/g/g1/serving/t1",
      branding: BRANDING,
    });
    const { html } = send.mock.calls[0][0];
    expect(html).toMatch(/href="https:\/\/grace\.church\/g\/g1\/serving\/t1"[^>]*>View schedule<\/a>/);
  });
});

// ── A member without an account can stop the emails from the email itself ────

describe("the way to stop serving emails", () => {
  const unsubscribe = {
    url: "https://two42.io/serving/go?token=t&x=1",
    headers: {
      "List-Unsubscribe": "<https://two42.io/api/serving/unsubscribe?token=t>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
  const assigned = {
    to: "a@b.org",
    name: "Jane",
    teamName: "Welcome Team",
    serviceDate: "2026-09-06",
    assignedByName: "Pat",
    cancelUrl: null,
    icsContent: "BEGIN:VCALENDAR\nEND:VCALENDAR",
    branding: BRANDING,
  };
  const broadcast = {
    to: "a@b.org",
    name: "Jane",
    teamName: "Welcome Team",
    fromName: "Pat",
    openDates: [{ date: "2026-09-06", url: "https://x/signup" }],
    scheduleUrl: "https://grace.church/g/g1/serving/t1",
    branding: BRANDING,
  };

  beforeEach(() => {
    send.mockClear();
  });

  it.each([
    ["You're serving", () => sendServingAssignedEmail({ ...assigned, unsubscribe })],
    ["the open-dates email", () => sendServingBroadcastEmail({ ...broadcast, unsubscribe })],
  ])("%s carries the link and both one-click headers when given them", async (_which, sendIt) => {
    await sendIt();
    const { html, headers } = send.mock.calls[0][0];
    expect(headers).toEqual(unsubscribe.headers);
    expect(html).toMatch(/href="https:\/\/two42\.io\/serving\/go\?token=t&amp;x=1"[^>]*>Stop these emails<\/a>/);
  });

  it.each([
    ["You're serving", () => sendServingAssignedEmail(assigned)],
    ["the open-dates email", () => sendServingBroadcastEmail({ ...broadcast, unsubscribe: null })],
  ])("%s carries neither otherwise", async (_which, sendIt) => {
    await sendIt();
    const payload = send.mock.calls[0][0];
    expect(payload).not.toHaveProperty("headers");
    expect(payload.html).not.toContain("Stop these emails");
  });

  it("the sign-up confirmation never carries them: no switch governs it", async () => {
    await sendServingConfirmationEmail({
      to: "a@b.org",
      name: "Jane",
      teamName: "Welcome Team",
      serviceDate: "2026-09-06",
      attendeesLabel: "Jane",
      cancelUrl: "https://x/cancel",
      icsContent: "BEGIN:VCALENDAR\nEND:VCALENDAR",
      branding: BRANDING,
    });
    const payload = send.mock.calls[0][0];
    expect(payload).not.toHaveProperty("headers");
    expect(payload.html).not.toContain("Stop these emails");
  });
});

// ── A failed notice's log carries neither the provider's message nor an address ─

describe("sendServingCancelNoticeEmail failing", () => {
  it("rethrows the failure and logs only the provider's error name", async () => {
    const providerError = {
      name: "validation_error",
      message: "Invalid `to` field: leader@b.org (Pat Leader)",
    };
    send.mockResolvedValueOnce({ data: null, error: providerError });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      sendServingCancelNoticeEmail({
        to: "leader@b.org",
        leaderName: "Pat Leader",
        memberLabel: "Jane",
        teamName: "Welcome Team",
        serviceDate: "2026-09-06",
        servingUrl: "https://x/serving",
        branding: BRANDING,
      }),
    ).rejects.toBe(providerError);

    const logged = JSON.stringify(log.mock.calls);
    log.mockRestore();
    expect(logged).toContain("validation_error");
    expect(logged).not.toContain("leader@b.org");
    expect(logged).not.toContain("Pat Leader");
  });
});
