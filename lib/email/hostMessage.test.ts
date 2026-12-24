import { describe, expect, it, vi } from "vitest";
import { sendHostMessageEmail, type HostMessageEmail } from "./hostMessage";

const EMAIL: HostMessageEmail = {
  to: "ava@hillside.church",
  name: "Ava",
  title: "Potluck",
  dateLabel: "Sunday, January 10",
  host: "Leah Park",
  replyTo: "leah@hillside.church",
  forLine: null,
  message: "One\n\ntwo",
  eventUrl: "https://two42.example/g/g1/calendar/e1",
  branding: {
    orgName: "Hillside",
    replyTo: "office@hillside.church",
    accent: "#B85C38",
    fromAddress: "noreply@two42.example",
    baseUrl: "https://two42.example",
  },
};
const TARGET = { orgId: "o1", messageId: "m1", readerId: "r1" };

async function sent(over: Partial<HostMessageEmail> = {}) {
  const send = vi.fn().mockResolvedValue({ data: { id: "x" }, error: null });
  await sendHostMessageEmail({ ...EMAIL, ...over }, TARGET, { emails: { send } as never, gate: { until: 0 } });
  return send.mock.calls[0][0] as { subject: string; html: string; replyTo: string; to: string };
}

describe("sendHostMessageEmail", () => {
  it("goes to one reader, and a reply reaches the host and not the church", async () => {
    expect(await sent()).toMatchObject({ to: "ava@hillside.church", replyTo: "leah@hillside.church" });
  });

  it("keeps the message's line breaks and shows its text as text", async () => {
    const { html } = await sent({ message: "One\n\n<b>two</b>", title: "A & B", host: "<i>Leah</i>", forLine: "This is for <u>Sam</u>." });
    expect(html).toContain("One<br /><br />&lt;b&gt;two&lt;/b&gt;");
    expect(html).toContain("&lt;i&gt;Leah&lt;/i&gt;");
    expect(html).toContain("&lt;u&gt;Sam&lt;/u&gt;");
    expect(html).not.toMatch(/<b>|<i>|<u>/);
  });

  it("puts no line break in the subject", async () => {
    expect((await sent({ title: "Pot\r\nBcc: x@example.org" })).subject).toBe("Pot Bcc: x@example.org, Sunday, January 10: a message from Leah Park");
  });

  it("has words for a host and a reader with no name", async () => {
    const { subject, html } = await sent({ host: null, name: null });
    expect(subject).toBe("Potluck, Sunday, January 10: a message from a host");
    expect(html).toContain("Hi, A host sent a message about");
    expect(html).toContain("Reply to this email to answer the host.");
  });

  it("says which switch stops it", async () => {
    expect((await sent()).html).toContain(
      'To stop these emails, turn off Email for Messages from hosts in <a href="https://two42.example/settings"',
    );
  });
});
