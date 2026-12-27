// The three notices about a request to join a team: who gets a push, that only
// an approved person can get the email instead, what a firing that fails or
// meets the daily limit leaves for the next, and what the push and the email
// carry. The claim itself is proven in supabase/tests/team_join_requests_suite.sql.

import { assert, assertEquals } from "jsr:@std/assert@1";
import type { PushNotice, PushOutcome, UndeliveredPush } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";
import {
  runTeamRequestNotices,
  TEAM_REQUEST_NOTICE_PAGE,
  teamRequestAskerName,
  teamRequestEmails,
  type TeamRequestNotice,
  type TeamRequestNoticesClient,
  type TeamRequestNoticesDeps,
  teamRequestPush,
  type TeamRequestSend,
} from "../_shared/team-request-notices.ts";

const NOW = new Date("2031-05-01T15:00:00Z");
const SITE = "https://two42.example";
const ORG: Org = { id: "org-a", name: "Grace", timezone: "America/Chicago", branding: null, org_email_domains: [] };
const OTHER: Org = { ...ORG, id: "org-b", name: "Hillside" };
const DEFAULTS = { displayName: "two42", accent: "#B85C38", platformAddress: "noreply@two42.example" };
const KINDS = ["asked", "approved", "declined"] as const;

/** A notice for the person `id`, whose notice is `n-<id>`. The claim answers email_on only for an approval. */
function notice(id: string, over: Partial<TeamRequestNotice> = {}): TeamRequestNotice {
  const kind = over.kind ?? "approved";
  return {
    id: `n-${id}`,
    kind,
    recipient_id: id,
    email: `${id}@example.test`,
    push_on: true,
    email_on: kind === "approved",
    can_push: true,
    waited: false,
    team_id: "t1",
    team_name: "Greeters",
    group_id: "g1",
    group_name: "Young families",
    asker_first_name: "Samuel",
    asker_last_name: "Lee",
    asker_preferred_name: "Sam",
    ...over,
  };
}

type Row = { state: string; emailAfter: number | null; claimed: boolean; over: Partial<TeamRequestNotice> };

/** The database as the claim and the mark leave it, for one church's notices, keyed by person. */
function database(people: Record<string, Partial<TeamRequestNotice>>, org: Org = ORG) {
  const rows = new Map<string, Row>(
    Object.entries(people).map(([id, over]) => [id, { state: "due", emailAfter: null, claimed: false, over }]),
  );
  const personOf = (noticeId: string) => noticeId.slice(2);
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
        if (fn === "team_join_notices_claim") {
          const skip = args._skip as string[];
          const page = [...rows].filter(([id, row]) =>
            !skip.includes(`n-${id}`) && !row.claimed &&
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
        if (fn === "team_join_notices_mark") {
          for (const noticeId of args._ids as string[]) {
            const row = rows.get(personOf(noticeId))!;
            row.state = args._state as string;
            row.emailAfter = args._email_after ? Date.parse(args._email_after as string) : null;
            row.claimed = false;
          }
          return Promise.resolve({ data: null, error: null });
        }
        throw new Error(`unexpected call ${fn}`);
      },
    } satisfies TeamRequestNoticesClient,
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
  const sent: TeamRequestSend[] = [];
  return {
    sent,
    to: () => sent.map((s) => s.refId),
    send(email: TeamRequestSend): Promise<SendOutcome> {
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
  over: Partial<TeamRequestNoticesDeps> = {},
  orgs: Org[] = [ORG],
) {
  return runTeamRequestNotices(db.client, orgs, {
    now: new Date(db.now),
    pusher,
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => teamRequestEmails(org, DEFAULTS, SITE),
    send: sender.send,
    ...over,
  });
}

const html = (send: TeamRequestSend) => send.payload.html as string;
const plain = (send: TeamRequestSend) => html(send).replace(/<br \/>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");
const hrefs = (send: TeamRequestSend) => [...html(send).matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

Deno.test("each notice goes as a push titled with the team, opens the team's page, and sends no email", async () => {
  const db = database({ lee: { kind: "asked" }, ann: { kind: "approved" }, bob: { kind: "declined" } });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  const data = { kind: "team_request", groupId: "g1", teamId: "t1" } as const;
  assertEquals(pusher.pushes, [
    { profileId: "lee", title: "Greeters", body: "Sam Lee asked to join the team.", data },
    { profileId: "ann", title: "Greeters", body: "You're on the team.", data },
    { profileId: "bob", title: "Greeters", body: "Your request to join was declined.", data },
  ]);
  assertEquals(sender.sent, []);
  assertEquals(db.states(), { lee: "pushed", ann: "pushed", bob: "pushed" });
  assertEquals(run.summary, { orgs: 1, notices: 3, emailsSent: 0, emailsWaiting: 0, failed: [], failedItems: [] });
});

Deno.test("a notice is marked before its push goes, so a firing that stops there never pushes it again", async () => {
  const db = database({ lee: { kind: "asked" }, ann: {} });
  const pusher = pusherOf();
  const order: string[] = [];
  await firing(db, {
    pushEach: (org, toggle, notices) => {
      order.push(`push while ${db.row("lee").state} and ${db.row("ann").state}`);
      return pusher.pushEach(org, toggle, notices);
    },
  }, senderOf());
  assertEquals(order, ["push while pushing and pushing"]);
});

Deno.test("an approved person a push cannot reach gets the email with Email on, and nothing with it off", async () => {
  const db = database({
    ann: {},
    bob: {},
    cal: {},
    dee: {},
    eve: { email_on: false },
    fay: { email: null },
    gus: { email: "  " },
  });
  const pusher = pusherOf({ ann: "no_phone", bob: "refused", cal: "unknown", dee: "gone", eve: "no_phone", fay: "gone", gus: "unknown" });
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(sender.to(), ["ann", "bob", "cal", "dee"]);
  assertEquals(db.states(), {
    ann: "emailed", bob: "emailed", cal: "emailed", dee: "emailed", eve: "none", fay: "none", gus: "none",
  });
  assertEquals([run.summary.notices, run.summary.emailsSent], [4, 4]);
  db.later();
  await firing(db, pusher, sender);
  assertEquals([pusher.pushes.length, sender.sent.length], [7, 4], "and nobody is told again");
});

Deno.test("an approved person with Push off gets the email and no push, and nothing with both off", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false, email_on: false } });
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(sender.sent[0].idempotencyKey, "team-request/n-ann");
  assertEquals(db.states(), { ann: "emailed", bob: "none" });
});

for (const kind of ["asked", "declined"] as const) {
  Deno.test(`a ${kind} notice never becomes an email, whatever became of its push`, async () => {
    // email_on true is what the claim never answers for these; the module must not send even so.
    const db = database({
      ann: { kind, email_on: true },
      bob: { kind, email_on: true },
      cal: { kind, email_on: true },
      dee: { kind, email_on: true, push_on: false },
      eve: { kind, email_on: true, can_push: false },
      fay: { kind },
    });
    const pusher = pusherOf({ ann: "no_phone", bob: "unknown", cal: "gone" });
    const sender = senderOf();
    const run = await firing(db, pusher, sender);
    assertEquals(pusher.pushes.map((p) => p.profileId), ["ann", "bob", "cal", "fay"]);
    assertEquals(sender.sent, []);
    assertEquals(db.states(), { ann: "none", bob: "none", cal: "none", dee: "none", eve: "none", fay: "pushed" });
    assertEquals(run.summary.notices, 1);
    await run.settleLate([{ notice: pusher.pushes[3], outcome: "refused" }]);
    assertEquals(sender.sent, [], "nor after a receipt that says the push reached nobody");
    assertEquals(db.states().fay, "none");
    assertEquals(run.summary.notices, 0);
    db.later();
    await firing(db, pusher, sender);
    assertEquals([pusher.pushes.length, sender.sent.length], [4, 0], "and nobody is pushed again");
  });

  Deno.test(`a ${kind} push that was refused, or never asked for, is tried by a later firing, with no email between`, async () => {
    const db = database({ ann: { kind }, bob: { kind } });
    const sender = senderOf();
    await firing(db, pusherOf({ ann: "refused", bob: "unsent" }), sender);
    assertEquals(db.states(), { ann: "due", bob: "due" });
    assertEquals(db.calls.filter((c) => c.fn === "team_join_notices_claim").length, 2, "not claimed again in this firing");
    db.later();
    const pusher = pusherOf();
    await firing(db, pusher, sender);
    assertEquals(pusher.pushes.map((p) => p.profileId), ["ann", "bob"]);
    assertEquals(db.states(), { ann: "pushed", bob: "pushed" });
    assertEquals(sender.sent, []);
  });
}

Deno.test("an approval whose push went, or may have, is never pushed again: only the email rule is left", async () => {
  const db = database({ ann: { can_push: false }, bob: { can_push: false, email_on: false } });
  const pusher = pusherOf();
  const sender = senderOf();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes, []);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "none" });
});

Deno.test("when the push service is never asked, an approved person who takes email gets it, and the push of one who does not is tried again", async () => {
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

Deno.test("phones that cannot be read fail the church once; the approved email goes, and the other pushes are tried again", async () => {
  const db = database({ ann: {}, lee: { kind: "asked" }, bob: { kind: "declined" } });
  const sender = senderOf();
  const run = await firing(db, { pushEach: () => Promise.reject(new Error("push_devices down")) }, sender);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", lee: "due", bob: "due" });
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "push", error: "push_devices down" }]);
});

Deno.test("at the day's email limit pushes still go, and each approved email waits for the reset without being tried", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: {}, lee: { kind: "asked" }, dan: { kind: "declined" } });
  const pusher = pusherOf();
  const sender = senderOf({ ann: "quota" });
  const run = await firing(db, pusher, sender);
  assertEquals(sender.to(), ["ann"], "the second email is not tried");
  assertEquals(pusher.pushes.map((p) => p.profileId), ["cal", "lee", "dan"]);
  assertEquals(db.states(), { ann: "waiting", bob: "waiting", cal: "pushed", lee: "pushed", dan: "pushed" });
  assert(db.row("ann").emailAfter! > db.now, "the email waits for the reset");
  assertEquals(db.row("ann").emailAfter, db.row("bob").emailAfter);
  assertEquals([run.summary.notices, run.summary.emailsSent, run.summary.emailsWaiting], [3, 0, 2]);
  assertEquals(db.calls.filter((c) => c.fn === "team_join_notices_claim").length, 2, "the waiting are not claimed again");

  db.later(db.row("ann").emailAfter! - db.now);
  const next = senderOf();
  await firing(db, pusher, next);
  assertEquals(next.to(), ["ann", "bob"]);
  assertEquals(next.sent[0].idempotencyKey, "team-request/n-ann");
  assertEquals(db.states().ann, "emailed");
  assertEquals(pusher.pushes.length, 3, "and a waiting email is never a push");
});

Deno.test("a waiting email whose send fails keeps waiting", async () => {
  const db = database({ ann: { waited: true, can_push: false } });
  db.row("ann").state = "waiting";
  db.row("ann").emailAfter = db.now;
  await firing(db, pusherOf(), senderOf({ ann: "retry" }));
  assertEquals(db.states(), { ann: "waiting" });
  assertEquals(db.row("ann").emailAfter, db.now);
});

Deno.test("an email Resend refuses, rate limits or that throws is tried by a later firing, once in this one", async () => {
  const db = database({ ann: { push_on: false }, bob: { push_on: false }, cal: { push_on: false }, dee: { push_on: false } });
  const sender = senderOf({ ann: "retry", bob: new Error("network"), cal: "rate_limited" });
  const run = await firing(db, pusherOf(), sender);
  assertEquals(sender.to(), ["ann", "bob", "cal"], "nothing is sent after the rate limit");
  // One that may have gone is never a push again; one that was not tried still can be.
  assertEquals(db.states(), { ann: "no_push", bob: "no_push", cal: "due", dee: "due" });
  assertEquals(run.summary.notices, 0);
  db.later();
  const next = senderOf();
  await firing(db, pusherOf(), next);
  assertEquals(next.to(), ["ann", "bob", "cal", "dee"]);
  assertEquals(db.states(), { ann: "emailed", bob: "emailed", cal: "emailed", dee: "emailed" });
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

Deno.test("a refused push is tried again when the email that would stand in for it could not start", async () => {
  const db = database({ ann: {} });
  const sender = senderOf();
  await firing(db, pusherOf({ ann: "refused" }), sender, { remainingMs: () => 15_000 });
  assertEquals(db.states(), { ann: "due" });
  db.later();
  const pusher = pusherOf();
  await firing(db, pusher, sender);
  assertEquals([pusher.pushes.length, sender.sent.length], [1, 0]);
  assertEquals(db.states(), { ann: "pushed" });
});

Deno.test("a push whose receipt says it reached nobody is followed by the email for an approval only", async () => {
  const db = database({ ann: {}, bob: { email_on: false }, cal: {}, lee: { kind: "asked" }, dan: { kind: "declined" } });
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await firing(db, pusher, sender);
  assertEquals(run.summary.notices, 5);
  const undelivered: UndeliveredPush[] = pusher.pushes
    .filter((p) => p.profileId !== "cal")
    .map((notice) => ({ notice, outcome: "refused" }));
  // A push of another run is not this one's to settle.
  undelivered.push({ notice: { ...pusher.pushes[2] }, outcome: "refused" });
  await run.settleLate(undelivered);
  assertEquals(sender.to(), ["ann"]);
  assertEquals(db.states(), { ann: "emailed", bob: "none", cal: "pushed", lee: "none", dan: "none" });
  assertEquals([run.summary.notices, run.summary.emailsSent], [2, 1]);
  db.later();
  await firing(db, pusher, sender);
  assertEquals(pusher.pushes.length, 5, "and nobody is pushed again");
  assertEquals(sender.sent.length, 1, "or emailed again");
});

Deno.test("nobody is told twice, except by the email after a push that cannot be confirmed", async () => {
  const db = database({ ann: {}, bob: {}, lee: { kind: "asked" }, dan: { kind: "declined" } });
  const pusher = pusherOf({ bob: "unknown" });
  const sender = senderOf();
  for (let i = 0; i < 3; i++) {
    const run = await firing(db, pusher, sender);
    await run.settleLate([]);
    db.later();
  }
  const told = [...pusher.pushes.map((p) => `push ${p.profileId}`), ...sender.to().map((id) => `email ${id}`)].sort();
  assertEquals(told, ["email bob", "push ann", "push bob", "push dan", "push lee"]);
});

Deno.test("every call carries its own church, and so do the pushes and the emails", async () => {
  const a = database({ ann: {}, bob: { push_on: false } }, ORG);
  const b = database({ cal: { kind: "asked" }, dee: { push_on: false } }, OTHER);
  const client: TeamRequestNoticesClient = {
    rpc: (fn, args) => (args._org_id === ORG.id ? a : b).client.rpc(fn, args),
  };
  const pusher = pusherOf();
  const sender = senderOf();
  const run = await runTeamRequestNotices(client, [ORG, OTHER], {
    now: NOW,
    pusher,
    remainingMs: () => 100_000,
    siteUrl: SITE,
    email: (org) => teamRequestEmails(org, DEFAULTS, SITE),
    send: sender.send,
  });
  assertEquals(pusher.orgs, ["org-a", "org-b"]);
  assertEquals(pusher.pushes.map((p) => p.profileId), ["ann", "cal"]);
  assertEquals(sender.to(), ["bob", "dee"]);
  for (const db of [a, b]) {
    assert(db.calls.length >= 3);
    assertEquals(db.calls.map((c) => c.fn).filter((fn) => !fn.startsWith("team_join_notices_")), []);
  }
  assertEquals(a.states(), { ann: "pushed", bob: "emailed" });
  assertEquals(b.states(), { cal: "pushed", dee: "emailed" });
  assertEquals([run.summary.orgs, run.summary.notices, run.summary.emailsSent], [2, 4, 2]);
  await run.settleLate([{ notice: pusher.pushes[0], outcome: "gone" }]);
  assertEquals(a.states(), { ann: "emailed", bob: "emailed" });
  assertEquals(b.calls.at(-1)!.fn, "team_join_notices_claim", "the late email is marked in its own church only");
});

Deno.test("notices are claimed a page at a time until none is left", async () => {
  const people = Object.fromEntries(
    Array.from({ length: TEAM_REQUEST_NOTICE_PAGE + 3 }, (_, i) => [`p${i}`, { kind: KINDS[i % 3] }]),
  );
  const db = database(people);
  const pusher = pusherOf();
  const run = await firing(db, pusher, senderOf());
  assertEquals(pusher.pushes.length, TEAM_REQUEST_NOTICE_PAGE + 3);
  assertEquals(run.summary.notices, TEAM_REQUEST_NOTICE_PAGE + 3);
  assertEquals(db.calls.filter((c) => c.fn === "team_join_notices_claim").length, 3);
});

Deno.test("a claim or a mark that fails is reported for its church and stops its notices", async () => {
  const db = database({ ann: {} });
  db.failing.add("team_join_notices_claim");
  const pusher = pusherOf();
  const run = await firing(db, pusher, senderOf());
  assertEquals(pusher.pushes, []);
  assertEquals(run.summary.failedItems, [{ org: "org-a", item: "notices", error: "team_join_notices_claim failed: team_join_notices_claim down" }]);

  const marks = database({ ann: {} });
  marks.failing.add("team_join_notices_mark");
  const second = await firing(marks, pusher, senderOf());
  assertEquals(pusher.pushes, [], "no push goes without its mark");
  assertEquals(second.summary.failedItems.length, 1);
});

Deno.test("the approved email names the team and the group, and links to the team's page and to Settings", async () => {
  const db = database({ ann: { push_on: false } });
  const sender = senderOf();
  await firing(db, pusherOf(), sender);
  const [send] = sender.sent;
  assertEquals(send.payload.subject, "You're on Greeters");
  assertEquals(send.payload.to, "ann@example.test");
  assertEquals(send.refId, "ann");
  assert(plain(send).includes("Your request to join Greeters in Young families was approved."), plain(send));
  assertEquals(hrefs(send), [`${SITE}/g/g1/serving/t1`, `${SITE}/settings`]);
});

Deno.test("the person who asked goes by their preferred name with their last name, and Someone with no name saved", () => {
  assertEquals(teamRequestAskerName(notice("lee", { kind: "asked" })), "Sam Lee");
  assertEquals(teamRequestAskerName(notice("lee", { kind: "asked", asker_preferred_name: " " })), "Samuel Lee");
  assertEquals(teamRequestAskerName(notice("lee", { kind: "asked", asker_last_name: null })), "Sam");
  const nameless = notice("lee", { kind: "asked", asker_first_name: null, asker_last_name: null, asker_preferred_name: null });
  assertEquals(teamRequestAskerName(nameless), "Someone");
  assertEquals(teamRequestPush(nameless).body, "Someone asked to join the team.");
});
