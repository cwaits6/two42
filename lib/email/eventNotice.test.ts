import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notice, NoticeReader } from "@/lib/events/noticeText";
import { sendEmail } from "./send";
import { noticeExpiry, sendEventNoticeEmail } from "./eventNotice";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));
vi.mock("./send", () => ({ sendEmail: vi.fn(async () => ({ error: null })) }));

const branding = { orgName: "Grace Church", replyTo: "office@example.test", accent: "#B85C38", fromAddress: "noreply@two42.example", baseUrl: "https://two42.example", orgId: "org" };
const reader = (facts: NoticeReader["facts"]) => ({
  profile_id: "p1", email: "ava@example.test", first_name: "Ava", preferred_name: null, push_on: true, email_on: true, is_own: true, is_waiting: false, about: [], facts,
});
const notice: Notice = {
  action: "change", scope: "date", group_id: "g1", note: "Bring <b>\na coat", timezone: "America/New_York",
  facts: { title: "Potluck\r\nBcc: x@example.test", moved: false }, author: { first_name: "Lee", last_name: "Park" }, readers: [],
};

beforeEach(() => vi.mocked(sendEmail).mockClear());

describe("sendEventNoticeEmail", () => {
  it("sends one email a reader, replies to the church, and waits no longer than its date", async () => {
    await sendEventNoticeEmail(notice, "n1", reader({ starts: "2027-01-11T00:00:00Z", was_starts: "2027-01-10T23:00:00Z", event_id: "e1", occurrence: "2027-01-11T00:00:00+00:00", asks: true }), branding);
    const [email, opts] = vi.mocked(sendEmail).mock.calls[0];
    expect(email).toMatchObject({ to: "ava@example.test", replyTo: "office@example.test", from: "Grace Church <noreply@two42.example>" });
    expect(email.subject).toBe("Changed: Potluck Bcc: x@example.test on Sunday, January 10");
    expect(email.html).toContain("https://two42.example/g/g1/calendar/e1?occurrence=2027-01-11T00%3A00%3A00.000Z");
    expect(email.html).toContain("Bring &lt;b&gt;<br />a coat");
    expect(opts).toEqual({ idempotencyKey: "event-notice/n1/p1", queue: { orgId: "org", profileId: "p1", expiresAt: new Date("2027-01-11T00:00:00Z") } });
  });

  it("has no button after a delete", async () => {
    await sendEventNoticeEmail({ ...notice, action: "delete" }, "n1", reader({ starts: "2027-01-11T00:00:00Z" }), branding);
    expect(vi.mocked(sendEmail).mock.calls[0][0].html).not.toContain("View event");
  });

  it("lapses at the date the reader had when it shows none", () => {
    expect(noticeExpiry({ facts: { was_starts: "2027-01-10T23:00:00Z" } })).toEqual(new Date("2027-01-10T23:00:00Z"));
  });
});
