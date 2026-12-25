// The invitation to a new event: who gets a push, who gets the email instead,
// what a firing that fails or meets the daily limit leaves for the next, and
// what the email and its links carry. The claim itself is proven in
// supabase/tests/event_invitations_suite.sql.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { invitationEmails } from "../_shared/event-invitation-email.ts";
import {
  type EventInvitationsClient,
  type EventInvitationsDeps,
  INVITATION_PAGE,
  type InvitationEvent,
  type InvitationPerson,
  type InvitationSend,
  invitationTarget,
  runEventInvitations,
} from "../_shared/event-invitations.ts";
import { createExpoPusher, type PushDevicesClient, type PushNotice, type PushOutcome, type UndeliveredPush } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";
import { logged } from "./logged.ts";

const NOW = new Date("2031-05-01T15:00:00Z");
const SITE = "https://two42.example";
const ORG: Org = { id: "org-a", name: "Grace", timezone: "America/Chicago", branding: null, org_email_domains: [] };
const DEFAULTS = { displayName: "two42", accent: "#B85C38", platformAddress: "noreply@two42.example" };
const EVENT: InvitationEvent = {
  id: "e1",
  group_id: "g1",
  group_name: "Young families",
  title: "Spring picnic",
  location: "Hall B",
  starts_at: "2031-05-10T17:00:00.000Z",
  date_event_id: null,
  asks: true,
  reply_by: null,
  recurrence_frequency: null,
  recurrence_interval: 1,
};

type Row = { state: string; emailAfter: number | null; claimed: boolean; person: Partial<InvitationPerson> };

/** The database as the claim and the mark leave it, for one event of one church. */
function database(people: Record<string, Partial<InvitationPerson>>, start: Partial<InvitationEvent> = {}, org: Org = ORG) {
  const rows = new Map<string, Row>(
    Object.entries(people).map(([id, person]) => [id, { state: "due", emailAfter: null, claimed: false, person }]),
  );
  const db = {
    event: { ...EVENT, ...start },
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
        if (fn === "event_invitations_open") return Promise.resolve({ data: [db.event.id], error: null });
        if (fn === "event_invitation_claim") {
          const skip = args._skip_profiles as string[];
          const page = [...rows].filter(([id, row]) =>
            !skip.includes(id) && !row.claimed &&
            (row.state === "due" || row.state === "no_push" || (row.state === "waiting" && row.emailAfter! <= db.now))
          ).slice(0, args._limit as number);
          for (const [, row] of page) row.claimed = true;
          const data = page.length === 0 ? null : {
            event: db.event,
            people: page.map(([id, row]): InvitationPerson => ({
              profile_id: id,
              email: `${id}@example.test`,
              first_name: id[0].toUpperCase() + id.slice(1),
              preferred_name: null,
              push_on: true,
              email_on: true,
              can_push: row.state === "due",
              waited: row.state === "waiting",
              about: [],
              ...row.person,
            })),
          };
          return Promise.resolve({ data, error: null });
        }
        if (fn === "event_invitation_mark") {
          for (const id of args._profile_ids as string[]) {
            const row = rows.get(id)!;
            row.state = args._state as string;
            row.emailAfter = args._email_after ? Date.parse(args._email_after as string) : null;
            row.claimed = false;
          }
          return Promise.resolve({ data: null, error: null });
        }
        throw new Error(`unexpected call ${fn}`);
      },
    } satisfies EventInvitationsClient,
  };
  return db;
}

/** A pusher that answers each person as told; everyone else is reached. */
function pusherOf(outcomes: Record<string, PushOutcome> = {}) {
  const pushes: PushNotice[] = [];
  return {
    pushes,
    pushEach(_org: string, toggle: unknown, notices: PushNotice[]): Promise<PushOutcome[]> {
      assertEquals(toggle, null, "the person's own choice was read by the claim, so no phone switch is asked for");
      pushes.push(...notices);
      return Promise.resolve(notices.map((n) => outcomes[n.profileId] ?? "reached"));
    },
  };
}

function senderOf(outcomes: Record<string, SendOutcome | Error> = {}) {
  const sent: InvitationSend[] = [];
  return {
    sent,
    to: () => sent.map((s) => s.refId),
    send(email: InvitationSend): Promise<SendOutcome> {
      sent.push(email);
      const outcome = outcomes[email.refId] ?? "sent";
      return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
    },
  };
}

function firing(
  db: ReturnType<typeof database>,
  pusher: ReturnType<typeof pusherOf>,
  sender: ReturnType<typeof senderOf>,
  over: Partial<EventInvitationsDeps> = {},
) {
  return runEventInvitations(db.client, [ORG], {
    now: new Date(db.now),
    pusher,
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => invitationEmails(org, DEFAULTS, SITE),
    send: sender.send,
    ...over,
  });
}

const html = (send: InvitationSend) => send.payload.html as string;
const hrefs = (send: InvitationSend) => [...html(send).matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

Deno.test("a member with Push on and a phone gets the push and no email", async () => {
  const db = database({ ann: {} });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes.map((p) => [p.profileId, p.title, p.body]), [
    ["ann", "New event: Spring picnic", "Saturday, May 10 at 12:00 PM · Hall B"],
  ]);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "pushed" });
  assertEquals([run.summary.invitations, run.summary.emailsSent], [1, 0]);
});

Deno.test("a person is marked before their push goes, so a firing that stops there never pushes them again", async () => {
  const db = database({ ann: {} });
  const pusher = pusherOf();
  const order: string[] = [];
  await firing(db, {
    pushes: pusher.pushes,
    pushEach: (org, toggle, notices) => {
      order.push(`push while ${db.row("ann").state}`);
      return pusher.pushEach(org, toggle, notices);
    },
  }, senderOf());
  assertEquals(order, ["push while pushing"]);
});

Deno.test("a member with no phone gets the email, and so does one with Push off and Email on", async () => {
  const db = database({ ann: {}, bob: { push_on: false } });
  const pusher = pusherOf({ ann: "no_phone" });
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["ann"], "nothing is pushed to someone with Push off");
  assertEquals(sender.to(), ["ann", "bob"]);
  assertEquals(db.states(), { ann: "emailed", bob: "emailed" });
  assertEquals([run.summary.invitations, run.summary.emailsSent], [2, 2]);
});

Deno.test("a member with both switches off, or with no phone and no address, gets nothing", async () => {
  const db = database({ ann: { push_on: false, email_on: false }, bob: { email: null }, cal: { email: "  " } });
  const sender = senderOf();
  const run = await firing(db, pusherOf({ bob: "no_phone", cal: "no_phone" }), sender);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "none", bob: "none", cal: "none" });
  assertEquals(run.summary.invitations, 0);
});

Deno.test("when the push service refuses every phone of a member, or they are gone, they get the email", async () => {
  const db = database({ ann: {}, bob: {} });
  const sender = senderOf();
  await firing(db, pusherOf({ ann: "refused", bob: "gone" }), sender);
  assertEquals(sender.to(), ["ann", "bob"]);
  assertEquals(db.states(), { ann: "emailed", bob: "emailed" });
});

Deno.test("a push with no clear result counts as not reached: the email goes if wanted, and no second push", async () => {
  const db = database({ ann: {}, bob: { email_on: false } });
  const pusher = pusherOf({ ann: "unknown", bob: "unknown" });
  const sender = senderOf({ ann: "retry" });
  await firing(db, pusher, sender);
  assertEquals(db.states(), { ann: "no_push", bob: "none" }, "the email that failed is left for later, without a push");
  db.later();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["ann", "bob"], "neither is pushed a second time");
  assertEquals(sender.to(), ["ann", "ann"]);
});

Deno.test("a firing that stopped with a push under way leaves only the email rule", async () => {
  const db = database({ ann: {} });
  db.row("ann").state = "pushing";
  db.later();
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals([sender.to(), db.states()], [["ann"], { ann: "emailed" }]);
});

Deno.test("with one phone reached and another in doubt the member gets no email", async () => {
  // Each read of the phones ends on an empty page.
  let reads = 0;
  const phones = [
    { id: "d1", profile_id: "ann", expo_push_token: "ExponentPushToken[one]" },
    { id: "d2", profile_id: "ann", expo_push_token: "ExponentPushToken[two]" },
  ];
  const chain = {
    eq: () => chain,
    in: () => chain,
    gt: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: reads++ % 2 === 0 ? phones : [], error: null }),
  };
  const devices = { from: () => ({ select: () => chain }) } as unknown as PushDevicesClient;
  const pusher = createExpoPusher(devices, {
    // One ticket taken, one that cannot be read.
    fetch: () => Promise.resolve(new Response(JSON.stringify({ data: [{ status: "ok", id: "t1" }, {}] }))),
  });
  const db = database({ ann: {} });
  const sender = senderOf();
  await logged(() => runEventInvitations(db.client, [ORG], {
    now: NOW, pusher, remainingMs: () => 100_000, siteUrl: SITE, email: (org) => invitationEmails(org, DEFAULTS, SITE), send: sender.send,
  }));
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { ann: "pushed" });
});

Deno.test("when the push service refuses a whole request, a member who takes email gets it, and the push of one who does not is tried again", async () => {
  const db = database({ ann: {}, bob: { email_on: false }, cal: { email: null } });
  const sender = senderOf();
  const first = pusherOf({ ann: "unsent", bob: "unsent", cal: "unsent" });
  const run = await firing(db, first, sender);
  assertEquals(first.pushes.length, 3, "handed back once, not claimed again in the same firing");
  assertEquals([db.states(), sender.to(), run.summary.invitations], [{ ann: "emailed", bob: "due", cal: "due" }, ["ann"], 1]);
  db.later();
  const second = pusherOf({ cal: "unsent" });
  await firing(db, second, sender);
  assertEquals(second.pushes.map((p) => p.profileId), ["bob", "cal"], "nobody who got the email is pushed as well");
  assertEquals([db.states(), sender.to()], [{ ann: "emailed", bob: "pushed", cal: "due" }, ["ann"]]);
});

Deno.test("an email that may have gone is never followed by a push, and is retried under the same key after midnight", async () => {
  const db = database({ ann: {}, bob: {} });
  const sender = senderOf({ ann: "retry", bob: "retry" });
  await firing(db, pusherOf({ ann: "unsent", bob: "no_phone" }), sender);
  assertEquals(db.states(), { ann: "no_push", bob: "no_push" });
  db.later(10 * 60 * 60_000);
  const second = pusherOf();
  const next = senderOf();
  await firing(db, second, next);
  assertEquals([second.pushes, next.to(), db.states()], [[], ["ann", "bob"], { ann: "emailed", bob: "emailed" }]);
  assertEquals(next.sent.map((s) => s.idempotencyKey), sender.sent.map((s) => s.idempotencyKey));
});

Deno.test("nothing more goes once the event has started, even part way through a page", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false } });
  const sender = senderOf();
  let at = NOW.getTime();
  await firing(db, pusherOf(), sender, {
    clock: () => at,
    send: (email) => {
      at = Date.parse(EVENT.starts_at);
      return sender.send(email);
    },
  });
  assertEquals([sender.to(), db.states()], [["ann"], { ann: "emailed", bob: "lapsed" }]);

  const late = database({ cal: {} });
  const pusher = pusherOf();
  await firing(late, pusher, sender, { clock: () => at });
  assertEquals([pusher.pushes, sender.to(), late.states()], [[], ["ann"], { cal: "lapsed" }]);
});

Deno.test("a firing that crosses the limit's reset does not claim the waiting people again", async () => {
  const db = database({ ann: { push_on: false } });
  db.now = Date.parse("2031-05-02T00:00:10Z");
  let left = 100_000;
  await firing(db, pusherOf(), senderOf({ ann: "quota" }), {
    now: new Date("2031-05-01T23:59:30Z"),
    remainingMs: () => (left -= 1_000),
  });
  assertEquals(db.calls.filter((c) => c.fn === "event_invitation_claim").length, 2);
  assertEquals(db.states(), { ann: "waiting" });
});

Deno.test("phones that cannot be read fail the event; the email goes to whoever takes it, and the rest wait for a later firing", async () => {
  const db = database({ ann: {}, bob: { email_on: false } });
  const sender = senderOf();
  let run!: Awaited<ReturnType<typeof firing>>;
  await logged(async () => {
    run = await firing(db, { pushes: [], pushEach: () => Promise.reject(new Error("push_devices query failed")) }, sender);
  });
  assertEquals(db.states(), { ann: "emailed", bob: "due" });
  assertEquals(sender.to(), ["ann"]);
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "e1", error: "push_devices query failed" }]);
});

Deno.test("at the day's email limit pushes still go, and each email waits for the reset without being tried", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: {} });
  const pusher = pusherOf();
  const sender = senderOf({ ann: "quota" });
  const run = await firing(db, pusher, sender);
  assertEquals(sender.to(), ["ann"], "after the limit is met no more email is tried");
  assertEquals(db.states(), { ann: "waiting", bob: "waiting", cal: "pushed" });
  assertEquals(db.row("bob").emailAfter, Date.parse("2031-05-02T00:00:00Z"), "until the limit resets");
  assertEquals([run.summary.invitations, run.summary.emailsWaiting], [1, 2]);

  db.later();
  await firing(db, pusher, senderOf());
  assertEquals(db.states().ann, "waiting", "a firing before the reset leaves it waiting");
});

Deno.test("a waiting email is built again when it goes, so it shows the event as it is then", async () => {
  const db = database({ ann: { push_on: false } });
  await firing(db, pusherOf(), senderOf({ ann: "quota" }));
  db.event = { ...db.event, starts_at: "2031-05-11T23:30:00.000Z", location: "The barn", asks: false };
  db.later(10 * 60 * 60_000);
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes, [], "and no push goes for it");
  assertEquals(db.states(), { ann: "emailed" });
  const [email] = sender.sent;
  assert(html(email).includes("Sunday, May 11 at 6:30 PM"), "the new time");
  assert(html(email).includes("The barn"), "the new location");
  assert(!html(email).includes("?reply="), "and no answer buttons now that RSVPs are off");
  assertEquals(email.idempotencyKey, "event-invitation/e1/ann");
});

Deno.test("a waiting email whose send fails keeps waiting", async () => {
  const db = database({ ann: { push_on: false } });
  await firing(db, pusherOf(), senderOf({ ann: "quota" }));
  db.later(10 * 60 * 60_000);
  await firing(db, pusherOf(), senderOf({ ann: "retry" }));
  assertEquals(db.states(), { ann: "waiting" });
  db.later();
  await firing(db, pusherOf(), senderOf());
  assertEquals(db.states(), { ann: "emailed" });
});

Deno.test("an email Resend refuses, rate limits or that throws is tried by a later firing, once in this one", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: { push_on: false } });
  const sender = senderOf({ ann: new Error("network"), bob: "rate_limited" });
  await logged(() => firing(db, pusherOf(), sender));
  assertEquals(sender.to(), ["ann", "bob"], "a rate limit stops the emails of the firing");
  assertEquals(db.states(), { ann: "no_push", bob: "due", cal: "due" });
  db.later();
  const next = senderOf();
  await firing(db, pusherOf(), next);
  assertEquals(next.to(), ["ann", "bob", "cal"]);
  assertEquals(next.sent[0].idempotencyKey, "event-invitation/e1/ann", "under the same key, so Resend sends it once");
});

Deno.test("no email is started when the firing has too little time left for one", async () => {
  const db = database({ ann: { push_on: false } });
  const sender = senderOf();
  await firing(db, pusherOf(), sender, { remainingMs: () => 5_000 });
  assertEquals([sender.sent, db.states()], [[], { ann: "due" }]);
});

Deno.test("a push whose receipt says it reached nobody is followed by the email rule in the same firing", async () => {
  const db = database({ ann: {}, bob: { email_on: false }, cal: {} });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(run.summary.invitations, 3);
  const undelivered: UndeliveredPush[] = pusher.pushes
    .filter((p) => p.profileId !== "cal")
    .map((notice) => ({ notice, outcome: "refused" }));
  await run.settleLate(undelivered);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "none", cal: "pushed" });
  assertEquals([run.summary.invitations, run.summary.emailsSent], [2, 1]);
  db.later();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.length, 3, "and nobody is pushed again");
});

Deno.test("with two churches, each event's calls, pushes and emails carry its own church", async () => {
  const grace: Org = { ...ORG, branding: { display_name: "Grace" } };
  const other: Org = { id: "org-b", name: "Hillside", timezone: "America/New_York", branding: { display_name: "Hillside" }, org_email_domains: [] };
  const churches = [
    { org: grace, db: database({ ann: {}, bob: { push_on: false }, cal: {} }) },
    { org: other, db: database({ dee: {}, eli: { push_on: false }, fay: {} }, { id: "e2", group_id: "g2" }, other) },
  ];
  const of = (orgId: string) => churches.find((c) => c.org.id === orgId)!;
  const client: EventInvitationsClient = {
    rpc(fn, args) {
      const { db } = of(args._org_id);
      if ("_event_id" in args) assertEquals(args._event_id, db.event.id, `${fn} names an event of the church it carries`);
      return db.client.rpc(fn, args);
    },
  };
  const pushedBy: Array<[string, string[]]> = [];
  const pusher = pusherOf();
  const builtFor: Array<[string, string, string]> = [];
  const sender = senderOf();
  const run = await runEventInvitations(client, churches.map((c) => c.org), {
    now: NOW,
    pusher: {
      pushEach(org, toggle, notices) {
        pushedBy.push([org, notices.map((n) => n.profileId)]);
        return pusher.pushEach(org, toggle, notices);
      },
    },
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => {
      const build = invitationEmails(org, DEFAULTS, SITE);
      return (event, person, url) => {
        builtFor.push([org.id, event.id, person.profile_id]);
        return build(event, person, url);
      };
    },
    send: sender.send,
  });

  assertEquals(pushedBy, [["org-a", ["ann", "cal"]], ["org-b", ["dee", "fay"]]]);
  assertEquals(pusher.pushes.map((p) => [p.profileId, p.body]), [
    ["ann", "Saturday, May 10 at 12:00 PM · Hall B"],
    ["cal", "Saturday, May 10 at 12:00 PM · Hall B"],
    ["dee", "Saturday, May 10 at 1:00 PM · Hall B"],
    ["fay", "Saturday, May 10 at 1:00 PM · Hall B"],
  ], "each push gives the date in its own church's time zone");
  assertEquals(builtFor, [["org-a", "e1", "bob"], ["org-b", "e2", "eli"]]);
  assertEquals(sender.sent.map((s) => [s.payload.from, s.payload.subject]), [
    ["Grace <noreply@two42.example>", "New event: Spring picnic on Saturday, May 10 at 12:00 PM"],
    ["Hillside <noreply@two42.example>", "New event: Spring picnic on Saturday, May 10 at 1:00 PM"],
  ]);
  assertEquals(run.summary.invitations, 6);

  // A late receipt is settled in the church of the push it is for.
  await run.settleLate(pusher.pushes.filter((p) => p.profileId === "fay").map((notice) => ({ notice, outcome: "refused" })));
  assertEquals(builtFor.at(-1), ["org-b", "e2", "fay"]);
  assertEquals(sender.sent.at(-1)!.payload.from, "Hillside <noreply@two42.example>");
  assertEquals(churches.map((c) => c.db.states()), [
    { ann: "pushed", bob: "emailed", cal: "pushed" },
    { dee: "pushed", eli: "emailed", fay: "emailed" },
  ]);
});

Deno.test("everyone is claimed a page at a time until nobody is left", async () => {
  const people = Object.fromEntries(Array.from({ length: INVITATION_PAGE + 3 }, (_, i) => [`p${String(i).padStart(3, "0")}`, {}]));
  const db = database(people);
  const pusher = pusherOf();
  await firing(db, pusher, senderOf());
  assertEquals(pusher.pushes.length, INVITATION_PAGE + 3);
  assertEquals(db.calls.filter((c) => c.fn === "event_invitation_claim").length, 3);
});

Deno.test("a claim that fails is reported for its event and sends nothing", async () => {
  const db = database({ ann: {} });
  db.failing.add("event_invitation_claim");
  const pusher = pusherOf();
  let run!: Awaited<ReturnType<typeof firing>>;
  const lines = await logged(async () => {
    run = await firing(db, pusher, senderOf());
  });
  assertEquals(pusher.pushes, []);
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "e1", error: "event_invitation_claim failed: event_invitation_claim down" }]);
  assert(lines.some((line) => line.step === "event_invitation_claim"));
});

Deno.test("the email of an event that asks for RSVPs has the three answer buttons, which open the event's page", async () => {
  const db = database({ ann: { push_on: false } }, { reply_by: "2031-05-09T02:00:00.000Z" });
  const sender = senderOf();
  await firing(db, pusherOf(), sender);
  const [email] = sender.sent;
  assertEquals(email.payload.to, "ann@example.test");
  assertEquals(email.payload.subject, "New event: Spring picnic on Saturday, May 10 at 12:00 PM");
  assertEquals(hrefs(email), [
    `${SITE}/g/g1/calendar/e1?reply=yes`,
    `${SITE}/g/g1/calendar/e1?reply=maybe`,
    `${SITE}/g/g1/calendar/e1?reply=no`,
    `${SITE}/settings`,
  ]);
  assert(html(email).includes("Thursday, May 8 at 9:00 PM"), "the reply-by date");
  assert(!html(email).includes("View event"));
});

Deno.test("the push carries the event's reply-by date", async () => {
  const db = database({ ann: {} }, { reply_by: "2031-05-09T02:00:00.000Z" });
  const pusher = pusherOf();
  await firing(db, pusher, senderOf());
  assertEquals(pusher.pushes[0].body, "Saturday, May 10 at 12:00 PM · Hall B · Reply by Thursday, May 8 at 9:00 PM");
});

Deno.test("the email of a repeating event that asks for no answer has no line about which date an answer is for", async () => {
  const db = database({ ann: { push_on: false } }, { asks: false, recurrence_frequency: "monthly" });
  const sender = senderOf();
  await firing(db, pusherOf(), sender);
  assert(html(sender.sent[0]).includes("<strong>Repeats:</strong> Monthly"));
  assert(html(sender.sent[0]).includes(">View event<"));
  assert(!html(sender.sent[0]).includes("Your answer is for"));
});

Deno.test("the email of an event set to every 2 weeks reads Every 2 weeks, and Weekly at the number 1", async () => {
  const repeats = async (recurrence_interval: number) => {
    const sender = senderOf();
    await firing(database({ ann: { push_on: false } }, { recurrence_frequency: "weekly", recurrence_interval }), pusherOf(), sender);
    return html(sender.sent[0]).match(/<strong>Repeats:<\/strong> ([^<]*)/)?.[1];
  };
  assertEquals(await repeats(2), "Every 2 weeks");
  assertEquals(await repeats(1), "Weekly");
});

Deno.test("the email of an event that asks for none has one button, which opens it", async () => {
  const db = database({ ann: { push_on: false } }, { asks: false });
  const sender = senderOf();
  await firing(db, pusherOf(), sender);
  assertEquals(hrefs(sender.sent[0]), [`${SITE}/g/g1/calendar/e1`, `${SITE}/settings`]);
  assert(html(sender.sent[0]).includes(">View event<"));
});

Deno.test("a repeating event's push and email open its first date, and the buttons answer that date", async () => {
  const db = database({ ann: { push_on: false }, bob: {} }, { recurrence_frequency: "monthly" });
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  const occurrence = "2031-05-10T17:00:00.000Z";
  assertEquals(pusher.pushes[0].data, { kind: "event_reminder", groupId: "g1", eventId: "e1", occurrence });
  assertEquals(pusher.pushes[0].body, "Starts Saturday, May 10 at 12:00 PM · Hall B");
  const page = `${SITE}/g/g1/calendar/e1?occurrence=${encodeURIComponent(occurrence)}`;
  assertEquals(hrefs(sender.sent[0]).slice(0, 3), [`${page}&reply=yes`, `${page}&reply=maybe`, `${page}&reply=no`]);
  assert(html(sender.sent[0]).includes("<strong>Repeats:</strong> Monthly"));
  assert(html(sender.sent[0]).includes("Your answer is for Saturday, May 10 at 12:00 PM. You can answer the other dates on the event&#39;s page."));
});

Deno.test("a first date edited on its own opens its own page", () => {
  const target = invitationTarget({ ...EVENT, recurrence_frequency: "monthly", date_event_id: "x1" });
  assertEquals(target, { path: "/g/g1/calendar/x1", data: { kind: "event_reminder", groupId: "g1", eventId: "x1" } });
  assertEquals(invitationTarget(EVENT).path, "/g/g1/calendar/e1");
});

Deno.test("a household member's invitation names the person without an account, and links to answer for them alone", async () => {
  const sam = "11111111-1111-4111-8111-111111111111";
  const db = database({ ann: { push_on: false, about: [{ id: sam, name: "Sam" }] }, bob: { about: [{ id: sam, name: "Sam" }] } });
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes[0].body, "Saturday, May 10 at 12:00 PM · Hall B · Sam is invited too");
  const [email] = sender.sent;
  assert(html(email).includes("Sam is invited too."));
  assert(html(email).includes(">Answer for Sam<"));
  assert(hrefs(email).includes(`${SITE}/g/g1/calendar/e1?for=${sam}`));
  assertEquals(sender.to(), ["ann"], "and nothing is sent about Sam on its own");
});

Deno.test("an invitation says nothing of who added the event or how to join its meeting, and carries no answer in its push", async () => {
  // More than the claim hands over: nothing may pass on what it was not asked to show.
  const extra = {
    added_by: "lead-1",
    added_by_name: "Lena Leader",
    meeting_url: "https://meet.example/room-77",
    meeting_id: "880 1234 5678",
    meeting_passcode: "open-sesame",
  };
  const db = database({ ann: {}, bob: { push_on: false } }, extra as Partial<InvitationEvent>);
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(Object.keys(pusher.pushes[0].data).sort(), ["eventId", "groupId", "kind"]);
  const said = JSON.stringify(pusher.pushes) + JSON.stringify(sender.sent);
  for (const secret of Object.values(extra)) assert(!said.includes(secret), `${secret} is in neither the push nor the email`);
  assert(!said.includes("Ann"), "nor is anyone else who was told");
});
