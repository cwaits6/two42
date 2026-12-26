// The notice to a person a host put down for an item: who gets a push, who gets
// the email instead, what a firing that fails or meets the daily limit leaves
// for the next, and what the push and the email carry. The claim itself is
// proven in supabase/tests/event_items_suite.sql.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  ITEM_NOTICE_PAGE,
  itemHostFirstName,
  itemHostName,
  type ItemNotice,
  itemNoticeEmails,
  itemNoticePush,
  type ItemNoticesClient,
  type ItemNoticesDeps,
  type ItemNoticeSend,
  itemNoticeTarget,
  runEventItemNotices,
} from "../_shared/event-item-notices.ts";
import type { PushNotice, PushOutcome, UndeliveredPush } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";
import { eventItemIdempotencyKey } from "../_shared/resend.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";

const NOW = new Date("2031-05-01T15:00:00Z");
const SITE = "https://two42.example";
const ORG: Org = { id: "org-a", name: "Grace", timezone: "America/Chicago", branding: null, org_email_domains: [] };
const OTHER: Org = { ...ORG, id: "org-b", name: "Hillside" };
const DEFAULTS = { displayName: "two42", accent: "#B85C38", platformAddress: "noreply@two42.example" };

/** A notice for the person `id`, whose sign-up is `s-<id>`. */
function notice(id: string, over: Partial<ItemNotice> = {}): ItemNotice {
  return {
    signup_id: `s-${id}`,
    recipient_id: id,
    email: `${id}@example.test`,
    first_name: id[0].toUpperCase() + id.slice(1),
    preferred_name: null,
    push_on: true,
    email_on: true,
    can_push: true,
    waited: false,
    host_first_name: "Robert",
    host_last_name: "Smith",
    host_preferred_name: null,
    item: "Dessert",
    event_id: "e1",
    group_id: "g1",
    occurrence_date: "2031-05-10",
    title: "Spring picnic",
    location: "Hall B",
    starts_at: "2031-05-10T17:00:00.000Z",
    ends_at: "2031-05-10T19:00:00.000Z",
    date_event_id: null,
    repeats: false,
    ...over,
  };
}

type Row = { state: string; emailAfter: number | null; claimed: boolean; over: Partial<ItemNotice> };

/** The database as the claim and the mark leave it, for one church's notices, keyed by person. */
function database(people: Record<string, Partial<ItemNotice>>, org: Org = ORG) {
  const rows = new Map<string, Row>(
    Object.entries(people).map(([id, over]) => [id, { state: "due", emailAfter: null, claimed: false, over }]),
  );
  const personOf = (signupId: string) => signupId.slice(2);
  const db = {
    now: NOW.getTime(),
    calls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    failing: new Set<string>(),
    states: () => Object.fromEntries([...rows].map(([id, row]) => [id, row.state])),
    row: (id: string) => rows.get(id)!,
    /** A later firing: what an earlier one left claimed or under way has gone stale. */
    later(ms = 15 * 60_000) {
      db.now += ms;
      for (const row of rows.values()) {
        row.claimed = false;
        if (row.state === "pushing") row.state = "no_push";
      }
    },
    client: {
      rpc(fn: string, args: { _org_id: string } & Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> {
        db.calls.push({ fn, args });
        assertEquals(args._org_id, org.id, `${fn} carries the church`);
        if (db.failing.has(fn)) return Promise.resolve({ data: null, error: { message: `${fn} down` } });
        if (fn === "event_item_notices_claim") {
          const skip = args._skip as string[];
          const page = [...rows].filter(([id, row]) =>
            !skip.includes(`s-${id}`) && !row.claimed &&
            (row.state === "due" || row.state === "no_push" || (row.state === "waiting" && row.emailAfter! <= db.now))
          ).slice(0, args._limit as number);
          for (const [, row] of page) row.claimed = true;
          return Promise.resolve({
            data: page.map(([id, row]) =>
              notice(id, { can_push: row.state === "due", waited: row.state === "waiting", ...row.over })
            ),
            error: null,
          });
        }
        if (fn === "event_item_notices_mark") {
          for (const signupId of args._signup_ids as string[]) {
            const row = rows.get(personOf(signupId))!;
            row.state = args._state as string;
            row.emailAfter = args._email_after ? Date.parse(args._email_after as string) : null;
            row.claimed = false;
          }
          return Promise.resolve({ data: null, error: null });
        }
        throw new Error(`unexpected call ${fn}`);
      },
    } satisfies ItemNoticesClient,
  };
  return db;
}

/** A pusher that answers each person as told; everyone else is reached. */
function pusherOf(outcomes: Record<string, PushOutcome> = {}) {
  const pushes: PushNotice[] = [];
  const orgs: string[] = [];
  return {
    pushes,
    orgs,
    pushEach(org: string, toggle: unknown, notices: PushNotice[]): Promise<PushOutcome[]> {
      assertEquals(toggle, null, "the person's own choice was read by the claim, so no phone switch is asked for");
      pushes.push(...notices);
      orgs.push(org);
      return Promise.resolve(notices.map((n) => outcomes[n.profileId] ?? "reached"));
    },
  };
}

function senderOf(outcomes: Record<string, SendOutcome | Error> = {}) {
  const sent: ItemNoticeSend[] = [];
  return {
    sent,
    to: () => sent.map((s) => s.refId),
    send(email: ItemNoticeSend): Promise<SendOutcome> {
      sent.push(email);
      const outcome = outcomes[email.refId] ?? "sent";
      return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
    },
  };
}

function firing(
  db: ReturnType<typeof database>,
  pusher: Pick<ReturnType<typeof pusherOf>, "pushEach">,
  sender: ReturnType<typeof senderOf>,
  over: Partial<ItemNoticesDeps> = {},
  orgs: Org[] = [ORG],
) {
  return runEventItemNotices(db.client, orgs, {
    now: new Date(db.now),
    pusher,
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => itemNoticeEmails(org, DEFAULTS, SITE),
    send: sender.send,
    clock: () => db.now,
    ...over,
  });
}

const html = (send: ItemNoticeSend) => send.payload.html as string;
const plain = (send: ItemNoticeSend) => html(send).replace(/<br \/>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");
const hrefs = (send: ItemNoticeSend) => [...html(send).matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

Deno.test("a person with Push on and a phone gets the push and no email", async () => {
  const db = database({ ann: {} });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes, [{
    profileId: "ann",
    title: "Spring picnic",
    body: "Robert put you down for Dessert on Saturday, May 10 at 12:00 PM.",
    data: { kind: "event_reminder", groupId: "g1", eventId: "e1" },
  }]);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "pushed" });
  assertEquals(run.summary, { orgs: 1, notices: 1, emailsSent: 0, emailsWaiting: 0, failed: [], failedItems: [] });
});

Deno.test("a notice is marked before its push goes, so a firing that stops there never pushes it again", async () => {
  const db = database({ ann: {} });
  const pusher = pusherOf();
  const order: string[] = [];
  await firing(db, {
    pushEach: (org, toggle, notices) => {
      order.push(`push while ${db.row("ann").state}`);
      return pusher.pushEach(org, toggle, notices);
    },
  }, senderOf());
  assertEquals(order, ["push while pushing"]);
});

Deno.test("a person with Push off and Email on gets the email and no push", async () => {
  const db = database({ ann: { push_on: false } });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(sender.sent[0].idempotencyKey, "event-item/s-ann");
  assertEquals(sender.sent[0].payload.to, "ann@example.test");
  assertEquals(db.states(), { ann: "emailed" });
  assertEquals([run.summary.notices, run.summary.emailsSent], [1, 1]);
});

Deno.test("a push that cannot reach a phone, is refused, or has no clear result is followed by the email, and by no second push", async () => {
  const db = database({ ann: {}, bob: {}, cal: {}, dee: {} });
  const pusher = pusherOf({ ann: "no_phone", bob: "refused", cal: "unknown", dee: "gone" });
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes.length, 4);
  assertEquals(sender.to(), ["ann", "bob", "cal", "dee"]);
  assertEquals(db.states(), { ann: "emailed", bob: "emailed", cal: "emailed", dee: "emailed" });
  assertEquals([run.summary.notices, run.summary.emailsSent], [4, 4]);
  db.later();
  await firing(db, pusher, sender);
  assertEquals([pusher.pushes.length, sender.sent.length], [4, 4]);
});

Deno.test("a person with both switches off, or with no phone and no address, gets nothing", async () => {
  const db = database({ ann: { push_on: false, email_on: false }, bob: { email: null }, cal: { email: "  " } });
  const pusher = pusherOf({ bob: "no_phone", cal: "no_phone" });
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["bob", "cal"]);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "none", bob: "none", cal: "none" });
  assertEquals(run.summary.notices, 0);
});

Deno.test("a notice whose push went, or may have, is never pushed again: only the email rule is left", async () => {
  const db = database({ ann: { can_push: false }, bob: { can_push: false, email_on: false } });
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "none" });
});

Deno.test("when the push service is never asked, a person who takes email gets it, and the push of one who does not is tried again", async () => {
  const db = database({ ann: {}, bob: { email_on: false } });
  const sender = senderOf();
  await firing(db, pusherOf({ ann: "unsent", bob: "unsent" }), sender);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "due" });
  db.later();
  const pusher = pusherOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["bob"]);
  assertEquals(db.states(), { ann: "emailed", bob: "pushed" });
});

Deno.test("a refused push with no email to stand in for it is tried by a later firing", async () => {
  const db = database({ ann: { email_on: false } });
  const sender = senderOf();
  await firing(db, pusherOf({ ann: "refused" }), sender);
  assertEquals(db.states(), { ann: "due" });
  db.later();
  const pusher = pusherOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.length, 1);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "pushed" });
});

Deno.test("phones that cannot be read fail the church once; the email goes to whoever takes it", async () => {
  const db = database({ ann: {}, bob: { email_on: false } });
  const sender = senderOf();
  const run = await firing(db, { pushEach: () => Promise.reject(new Error("devices down")) }, sender);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "due" });
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "push", error: "devices down" }]);
});

Deno.test("at the day's email limit pushes still go, and each email waits for the reset without being tried", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: {} });
  const pusher = pusherOf();
  const sender = senderOf({ ann: "quota" });
  const run = await firing(db, pusher, sender);
  assertEquals(sender.to(), ["ann"], "the second email is not tried");
  assertEquals(pusher.pushes.map((p) => p.profileId), ["cal"]);
  assertEquals(db.states(), { ann: "waiting", bob: "waiting", cal: "pushed" });
  assert(db.row("ann").emailAfter! > db.now, "the email waits for the reset");
  assertEquals(db.row("ann").emailAfter, db.row("bob").emailAfter);
  assertEquals([run.summary.notices, run.summary.emailsSent, run.summary.emailsWaiting], [1, 0, 2]);
  assertEquals(db.calls.filter((c) => c.fn === "event_item_notices_claim").length, 2, "the waiting are not claimed again");

  db.later(db.row("ann").emailAfter! - db.now);
  const next = senderOf();
  await firing(db, pusher, next);
  assertEquals(next.to(), ["ann", "bob"]);
  assertEquals(next.sent[0].idempotencyKey, "event-item/s-ann");
  assertEquals(db.states(), { ann: "emailed", bob: "emailed", cal: "pushed" });
});

Deno.test("a waiting email whose send fails keeps waiting", async () => {
  const db = database({ ann: { push_on: false } });
  await firing(db, pusherOf(), senderOf({ ann: "quota" }));
  db.later(db.row("ann").emailAfter! - db.now);
  await firing(db, pusherOf(), senderOf({ ann: "retry" }));
  assertEquals(db.states(), { ann: "waiting" });
  assertEquals(db.row("ann").emailAfter, db.now);
});

Deno.test("an email Resend refuses, rate limits or that throws is tried by a later firing, once in this one", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: { push_on: false }, dee: { push_on: false } });
  const sender = senderOf({ ann: "retry", bob: new Error("network"), cal: "rate_limited" });
  await firing(db, pusherOf(), sender);
  assertEquals(sender.to(), ["ann", "bob", "cal"], "nothing follows a rate limit");
  // An email that may have gone is never followed by a push.
  assertEquals(db.states(), { ann: "no_push", bob: "no_push", cal: "due", dee: "due" });
  db.later();
  const next = senderOf();
  await firing(db, pusherOf(), next);
  assertEquals(next.to(), ["ann", "bob", "cal", "dee"]);
});

Deno.test("no email is started when the firing has too little time left for one, and nothing is claimed with none left", async () => {
  const db = database({ ann: { push_on: false } });
  const sender = senderOf();
  await firing(db, pusherOf(), sender, { remainingMs: () => 15_000 });
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "due" });

  const idle = database({ ann: {} });
  await firing(idle, pusherOf(), sender, { remainingMs: () => 0 });
  assertEquals(idle.calls, []);
});

Deno.test("no email is started once the date has ended, and no push either", async () => {
  const db = database({ ann: { push_on: false }, bob: {}, cal: { push_on: false, ends_at: "2031-05-12T19:00:00.000Z" } });
  db.now = Date.parse("2031-05-10T19:00:00.000Z");
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals(sender.to(), ["cal"]);
  assertEquals(db.states(), { ann: "none", bob: "none", cal: "emailed" });
  assertEquals(run.summary.notices, 1);
});

Deno.test("a push whose receipt says it reached nobody is followed by the email rule in the same firing", async () => {
  const db = database({ ann: {}, bob: { email_on: false }, cal: {} });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(run.summary.notices, 3);
  const undelivered: UndeliveredPush[] = pusher.pushes
    .filter((p) => p.profileId !== "cal")
    .map((notice) => ({ notice, outcome: "refused" }));
  // A push of another run is not this one's to settle.
  undelivered.push({ notice: { ...pusher.pushes[2] }, outcome: "refused" });
  await run.settleLate(undelivered);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "none", cal: "pushed" });
  assertEquals([run.summary.notices, run.summary.emailsSent], [2, 1]);
  db.later();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.length, 3, "and nobody is pushed again");
});

Deno.test("every call carries its own church, and so do the pushes and the emails", async () => {
  const a = database({ ann: {}, bob: { push_on: false } }, ORG);
  const b = database({ cal: {}, dee: { push_on: false } }, OTHER);
  const client: ItemNoticesClient = {
    rpc: (fn, args) => (args._org_id === ORG.id ? a : b).client.rpc(fn, args),
  };
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await runEventItemNotices(client, [ORG, OTHER], {
    now: NOW,
    pusher,
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => itemNoticeEmails(org, DEFAULTS, SITE),
    send: sender.send,
    clock: () => NOW.getTime(),
  });
  assertEquals(pusher.orgs, ["org-a", "org-b"]);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["ann", "cal"]);
  assertEquals(sender.to(), ["bob", "dee"]);
  for (const db of [a, b]) {
    assert(db.calls.length >= 3);
    assertEquals(db.calls.map((c) => c.fn).filter((fn) => !fn.startsWith("event_item_notices_")), []);
  }
  assertEquals(a.states(), { ann: "pushed", bob: "emailed" });
  assertEquals(b.states(), { cal: "pushed", dee: "emailed" });
  assertEquals([run.summary.orgs, run.summary.notices, run.summary.emailsSent], [2, 4, 2]);
  await run.settleLate([{ notice: pusher.pushes[1], outcome: "gone" }]);
  assertEquals(b.states(), { cal: "emailed", dee: "emailed" });
  assertEquals(a.calls.at(-1)!.fn, "event_item_notices_claim", "the late email is marked in its own church only");
});

Deno.test("notices are claimed a page at a time until none is left", async () => {
  const people = Object.fromEntries(Array.from({ length: ITEM_NOTICE_PAGE + 5 }, (_, i) => [`p${i}`, {}]));
  const db = database(people);
  const pusher = pusherOf();
  const run = await firing(db, pusher, senderOf());
  assertEquals(run.summary.notices, ITEM_NOTICE_PAGE + 5);
  const claims = db.calls.filter((c) => c.fn === "event_item_notices_claim");
  assertEquals(claims.map((c) => c.args._limit), [ITEM_NOTICE_PAGE, ITEM_NOTICE_PAGE, ITEM_NOTICE_PAGE]);
});

Deno.test("a claim or a mark that fails is reported for its church and stops its notices", async () => {
  const db = database({ ann: {} });
  db.failing.add("event_item_notices_claim");
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals([pusher.pushes, sender.sent], [[], []]);
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "notices", error: "event_item_notices_claim failed: event_item_notices_claim down" }]);

  const unmarked = database({ ann: {} });
  unmarked.failing.add("event_item_notices_mark");
  const second = await firing(unmarked, pusher, sender);
  assertEquals(pusher.pushes, [], "no push goes without its mark");
  assertEquals(second.summary.failedItems.length, 1);
});

Deno.test("the email names the host, the item, the event, the date and the place, and links to the event and to Settings", async () => {
  const db = database({ ann: { push_on: false, host_preferred_name: "Bob" } });
  const sender = senderOf();
  await firing(db, pusherOf(), sender);
  const [send] = sender.sent;
  assertEquals(send.payload.subject, "You're down for Dessert: Spring picnic");
  const text = plain(send);
  assert(text.includes("Bob Smith put you down for Dessert."), text);
  assert(text.includes("Spring picnic\nWhen: Saturday, May 10 at 12:00 PM\nWhere: Hall B"), text);
  assert(text.includes("Can't do it? Open the event and take your name off."), text);
  assertEquals(hrefs(send), [`${SITE}/g/g1/calendar/e1`, `${SITE}/settings`]);
});

Deno.test("a notice whose host is gone says A host, in the push and in the email", () => {
  const gone = notice("ann", { host_first_name: null, host_last_name: null, host_preferred_name: null });
  assertEquals(itemHostFirstName(gone), "A host");
  assertEquals(itemHostName(gone), "A host");
  assertEquals(itemNoticePush(gone, "America/Chicago").body, "A host put you down for Dessert on Saturday, May 10 at 12:00 PM.");
  const email = itemNoticeEmails(ORG, DEFAULTS, SITE)({ ...gone, email: "ann@example.test" }, `${SITE}/x`);
  assert((email.html as string).includes("A host put you down for <strong>Dessert</strong>."));
});

Deno.test("the host goes by their preferred name, with their last name in the email only", () => {
  const n = notice("ann", { host_preferred_name: " Bob " });
  assertEquals([itemHostFirstName(n), itemHostName(n)], ["Bob", "Bob Smith"]);
  assertEquals([itemHostFirstName(notice("ann")), itemHostName(notice("ann"))], ["Robert", "Robert Smith"]);
  assertEquals(itemHostName(notice("ann", { host_last_name: null })), "Robert");
});

Deno.test("a tap opens the event's page on the notice's date", () => {
  assertEquals(itemNoticeTarget(notice("ann")), {
    path: "/g/g1/calendar/e1",
    data: { kind: "event_reminder", groupId: "g1", eventId: "e1" },
  });
  assertEquals(itemNoticeTarget(notice("ann", { repeats: true })), {
    path: "/g/g1/calendar/e1?occurrence=2031-05-10T17%3A00%3A00.000Z",
    data: { kind: "event_reminder", groupId: "g1", eventId: "e1", occurrence: "2031-05-10T17:00:00.000Z" },
  });
  // A date edited on its own has its own page, and needs no date in the link.
  assertEquals(itemNoticeTarget(notice("ann", { repeats: true, date_event_id: "e9" })), {
    path: "/g/g1/calendar/e9",
    data: { kind: "event_reminder", groupId: "g1", eventId: "e9" },
  });
});

Deno.test("an assignment's email has one key, whoever it is built for", () => {
  assertEquals(eventItemIdempotencyKey({ signupId: "s1" }), "event-item/s1");
});
