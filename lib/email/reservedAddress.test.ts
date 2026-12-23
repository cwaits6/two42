import { describe, expect, it, vi } from "vitest";
import { sendEmail } from "@/lib/email/send";
import { deliverable, isReservedAddress } from "@/supabase/functions/_shared/reserved-address";

describe("isReservedAddress", () => {
  it.each([
    "ann@example.test",
    "ann@example.com",
    "ann@mail.example.org",
    "Ann Lee <ann@EXAMPLE.net>",
    "x@no-login.invalid",
    "admin@local.dev",
    "ann@localhost",
    "ann@printer.local",
  ])("%s takes no mail", (address) => expect(isReservedAddress(address)).toBe(true));

  it.each([
    "ann@gmail.com",
    "ann@example.church",
    "ann@myexample.com",
    "ann@contest.org",
    "ann@example.com.au",
    "test@hillside.church",
    "Ann <ann@local.church>",
    "example.test@gmail.com",
  ])("%s can take mail", (address) => expect(isReservedAddress(address)).toBe(false));
});

describe("deliverable", () => {
  it("keeps the recipients that can take mail, in the shape they came in", () => {
    expect(deliverable("ann@gmail.com")).toBe("ann@gmail.com");
    expect(deliverable(["ann@gmail.com", "bo@example.test"])).toEqual(["ann@gmail.com"]);
    expect(deliverable(["bo@example.test"])).toBeNull();
    expect(deliverable("bo@example.test")).toBeNull();
  });
});

describe("sendEmail to a reserved address", () => {
  const email = { from: "two42 <noreply@two42.io>", subject: "Hello", html: "<p>Hello</p>" };

  it("asks Resend for nothing, keeps nothing and counts as sent", async () => {
    const send = vi.fn();
    const keep = vi.fn();
    // A gate still closed: an email over the quota would be kept.
    const result = await sendEmail(
      { ...email, to: "ann@example.test" },
      { emails: { send }, keep, gate: { until: Infinity }, queue: { orgId: "org-1" } },
    );
    expect(result).toEqual({ error: null });
    expect(send).not.toHaveBeenCalled();
    expect(keep).not.toHaveBeenCalled();
  });

  it("still sends to the other recipients", async () => {
    const send = vi.fn().mockResolvedValue({ data: { id: "1" }, error: null, headers: null });
    await sendEmail({ ...email, to: ["admin@local.dev", "ann@gmail.com"] }, { emails: { send } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: ["ann@gmail.com"], subject: "Hello" });
  });
});
