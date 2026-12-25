// Push first for a notice with no sent record: who gets the email after the
// pushes are answered, and what the sender is told.

import { assertEquals } from "jsr:@std/assert@1";
import type { PushNotice, PushOutcome } from "../_shared/expo-push.ts";
import { type EmailState, type PushFirstPerson, sendPushFirst } from "../_shared/push-first.ts";

const notice = (profileId: string): PushNotice => ({
  profileId,
  title: "Greeters",
  body: "Body.",
  data: { kind: "serving", groupId: "g1", teamId: "t1" },
});

function setup(outcomes: Record<string, PushOutcome> | "throws" = {}) {
  const pushed: Array<{ orgId: string; ids: string[] }> = [];
  const mailed: string[] = [];
  const errors: unknown[] = [];
  const person = (profileId: string, takes: { push?: boolean; email?: EmailState | "throws" | null }): PushFirstPerson => ({
    profileId,
    push: takes.push ? notice(profileId) : null,
    email: takes.email
      ? () => {
        mailed.push(profileId);
        return takes.email === "throws" ? Promise.reject(new Error("resend down")) : Promise.resolve(takes.email as EmailState);
      }
      : null,
  });
  const deps = {
    pusher: {
      pushEach: (orgId: string, _toggle: null, notices: PushNotice[]) => {
        if (outcomes === "throws") return Promise.reject(new Error("push_devices query failed"));
        pushed.push({ orgId, ids: notices.map((n) => n.profileId) });
        return Promise.resolve(notices.map((n): PushOutcome => outcomes[n.profileId] ?? "no_phone"));
      },
    },
    onPushError: (err: unknown) => errors.push(err),
  };
  return { pushed, mailed, errors, person, deps };
}

Deno.test("a person a push reaches gets no email and is told once", async () => {
  const t = setup({ ann: "reached" });
  const send = await sendPushFirst("org-a", [t.person("ann", { push: true, email: "sent" })], t.deps);
  assertEquals(t.pushed, [{ orgId: "org-a", ids: ["ann"] }]);
  assertEquals(t.mailed, []);
  assertEquals(send.result, { told: 1, queued: 0, missed: 0, unconfirmed: 0 });
  assertEquals(send.awaitsReceipts, true);
});

for (const outcome of ["no_phone", "gone", "refused", "unsent", "unknown"] as const) {
  Deno.test(`a push that answers ${outcome} is followed by the email`, async () => {
    const t = setup({ ann: outcome });
    const send = await sendPushFirst("org-a", [t.person("ann", { push: true, email: "sent" })], t.deps);
    assertEquals(t.mailed, ["ann"]);
    assertEquals(send.result, { told: 1, queued: 0, missed: 0, unconfirmed: 0 });
    assertEquals(send.awaitsReceipts, false);
  });
}

Deno.test("only the people who may have a push are pushed, in one call, and the rest get the email", async () => {
  const t = setup({ ann: "reached", cat: "reached" });
  const send = await sendPushFirst("org-a", [
    t.person("ann", { push: true, email: "sent" }),
    t.person("bob", { email: "sent" }),
    t.person("cat", { push: true }),
  ], t.deps);
  assertEquals(t.pushed, [{ orgId: "org-a", ids: ["ann", "cat"] }]);
  assertEquals(t.mailed, ["bob"]);
  assertEquals(send.result, { told: 3, queued: 0, missed: 0, unconfirmed: 0 });
});

Deno.test("nobody to push means the push service is never called", async () => {
  const t = setup("throws");
  const send = await sendPushFirst("org-a", [t.person("bob", { email: "sent" })], t.deps);
  assertEquals(t.errors, []);
  assertEquals(send.result.told, 1);
  assertEquals(send.awaitsReceipts, false);
});

Deno.test("a person nothing could reach before the send began is not counted", async () => {
  const t = setup({});
  const send = await sendPushFirst("org-a", [
    t.person("ann", { push: true }),
    t.person("bob", {}),
  ], t.deps);
  assertEquals(send.result, { told: 0, queued: 0, missed: 0, unconfirmed: 0 });
});

Deno.test("with Email off, a push that failed is a miss, and one nobody can confirm is counted as unconfirmed", async () => {
  const t = setup({ ann: "refused", bob: "unknown", cat: "gone", dan: "unsent" });
  const send = await sendPushFirst("org-a", ["ann", "bob", "cat", "dan"].map((id) => t.person(id, { push: true })), t.deps);
  assertEquals(t.mailed, []);
  assertEquals(send.result, { told: 0, queued: 0, missed: 4, unconfirmed: 1 });
});

Deno.test("an email kept for the daily limit is queued, and one that fails or throws is a miss", async () => {
  const t = setup({ dan: "unknown" });
  const send = await sendPushFirst("org-a", [
    t.person("ann", { email: "queued" }),
    t.person("bob", { email: "failed" }),
    t.person("cat", { email: "throws" }),
    t.person("dan", { push: true, email: "failed" }),
  ], t.deps);
  assertEquals(t.mailed, ["ann", "bob", "cat", "dan"]);
  assertEquals(send.result, { told: 0, queued: 1, missed: 3, unconfirmed: 1 });
});

Deno.test("phones that cannot be read are reported once and everyone gets the email", async () => {
  const t = setup("throws");
  const send = await sendPushFirst("org-a", [
    t.person("ann", { push: true, email: "sent" }),
    t.person("bob", { push: true }),
  ], t.deps);
  assertEquals(t.errors.length, 1);
  assertEquals(t.mailed, ["ann"]);
  assertEquals(send.result, { told: 1, queued: 0, missed: 1, unconfirmed: 0 });
  assertEquals(send.awaitsReceipts, false);
});

Deno.test("a receipt that says nobody got the push sends that person's email, once, and changes no number", async () => {
  const t = setup({ ann: "reached", bob: "reached", cat: "reached" });
  const people = [
    t.person("ann", { push: true, email: "sent" }),
    t.person("bob", { push: true }),
    t.person("cat", { push: true, email: "throws" }),
  ];
  const send = await sendPushFirst("org-a", people, t.deps);
  const before = { ...send.result };
  await send.settle([
    { notice: people[0].push!, outcome: "refused" },
    { notice: people[1].push!, outcome: "refused" },
    { notice: people[2].push!, outcome: "unknown" },
    // Another send's notice is nobody here.
    { notice: notice("ann"), outcome: "refused" },
  ]);
  assertEquals(t.mailed, ["ann", "cat"]);
  assertEquals(send.result, before);
});
