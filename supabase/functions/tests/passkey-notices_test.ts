// The "passkey added" email: its words, who it goes to, and what a firing that
// fails or meets the quota leaves for the next. The queue itself is proven in
// supabase/tests/passkey_sign_in_suite.sql.

import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { passkeyAddedEmail } from "../_shared/email-html.ts";
import { type PasskeyNotice, type PasskeyNoticesClient, runPasskeyNotices } from "../_shared/passkey-notices.ts";
import { nextQuotaReset } from "../_shared/rate-limit.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";

const NOW = new Date("2031-05-01T15:00:00Z");
const FROM = "two42 <noreply@two42.example>";
const EMAIL = passkeyAddedEmail({
  appName: "two42",
  accent: "#B85C38",
  passkeysUrl: "https://two42.example/settings/passkeys",
});

function setUp(outcomes: (SendOutcome | Error)[], notices = ["a", "b"]) {
  const settled: Record<string, unknown>[] = [];
  const sent: { refId: string; idempotencyKey?: string; payload: Record<string, unknown> }[] = [];
  const queue: PasskeyNotice[] = notices.map((n) => ({ id: `n-${n}`, user_id: `u-${n}`, email: `${n}@church.example` }));
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "passkey_notices_claim") return Promise.resolve({ data: queue, error: null });
      settled.push(args);
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as PasskeyNoticesClient;
  const run = (remainingMs?: () => number) =>
    runPasskeyNotices(client, {
      now: NOW,
      from: FROM,
      email: EMAIL,
      remainingMs,
      send: (send) => {
        sent.push(send);
        const outcome = outcomes.shift() ?? "sent";
        return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
      },
    });
  return { run, settled, sent };
}

Deno.test("the email has the ticket's words and a link to the passkeys", () => {
  assertEquals(EMAIL.subject, "A passkey was added to your two42 account");
  assertStringIncludes(
    EMAIL.html,
    "A passkey was added to your two42 account. It can be used to sign in as you. If you didn&#39;t add it, delete it in Settings and change your password.",
  );
  assertStringIncludes(EMAIL.html, 'href="https://two42.example/settings/passkeys"');
});

Deno.test("each notice goes once to the sign-in address, as two42, and is then gone", async () => {
  const { run, settled, sent } = setUp([]);
  assertEquals(await run(), { sent: 2, refused: 0, waiting: 0, failed: false });
  assertEquals(sent.map((s) => [s.payload.from, s.payload.to, s.payload.subject, s.idempotencyKey, s.refId]), [
    [FROM, "a@church.example", EMAIL.subject, "passkey-added/n-a", "u-a"],
    [FROM, "b@church.example", EMAIL.subject, "passkey-added/n-b", "u-b"],
  ]);
  assertEquals(settled, [{ _id: "n-a", _outcome: "sent" }, { _id: "n-b", _outcome: "sent" }]);
});

Deno.test("a refused one is tried again later, and the next still goes", async () => {
  for (const failure of ["retry", new Error("down")] as const) {
    const { run, settled } = setUp([failure]);
    assertEquals(await run(), { sent: 1, refused: 1, waiting: 0, failed: false });
    assertEquals(settled, [{ _id: "n-a", _outcome: "retry" }, { _id: "n-b", _outcome: "sent" }]);
  }
});

Deno.test("the quota stops the run until it resets, counting no try", async () => {
  const { run, settled, sent } = setUp(["quota"]);
  assertEquals(await run(), { sent: 0, refused: 0, waiting: 2, failed: false });
  assertEquals(sent.length, 1);
  const _send_after = nextQuotaReset(NOW).toISOString();
  assertEquals(settled, [
    { _id: "n-a", _outcome: "later", _send_after },
    { _id: "n-b", _outcome: "later", _send_after },
  ]);
});

Deno.test("a rate limit, or a firing out of time, leaves the rest for the next firing", async () => {
  const limited = setUp(["rate_limited"]);
  assertEquals((await limited.run()).waiting, 2);
  assertEquals(limited.settled, [{ _id: "n-a", _outcome: "later" }, { _id: "n-b", _outcome: "later" }]);
  const late = setUp([]);
  assertEquals((await late.run(() => 0)).waiting, 2);
  assertEquals(late.sent, []);
});

Deno.test("a claim that fails sends nothing and says so", async () => {
  const client = { rpc: () => Promise.resolve({ data: null, error: { message: "down" } }) } as unknown as PasskeyNoticesClient;
  const summary = await runPasskeyNotices(client, {
    now: NOW,
    from: FROM,
    email: EMAIL,
    send: () => Promise.reject(new Error("never")),
  });
  assertEquals(summary, { sent: 0, refused: 0, waiting: 0, failed: true });
});
