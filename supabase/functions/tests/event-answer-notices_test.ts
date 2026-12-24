// What a host is told about answers to their event: what a claim comes to, how
// it is grouped and worded, which way it goes, and what a firing that stops
// part way leaves for the next. The claim itself is proven in
// supabase/tests/event_answer_notices_suite.sql.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type AnswerNoticesClient,
  type AnswerNoticesDeps,
  type ClaimedHost,
  type ClaimedTell,
  finishAnswerNotices,
  HOST_PAGE,
  netAnswers,
  runDailyAnswerNotices,
  runEachAnswerNotices,
} from "../_shared/event-answer-notices.ts";
import type { AnswerState, AnswerTotals } from "../_shared/event-answer-text.ts";
import { cycleStart } from "../_shared/event-reminder-due.ts";
import { createExpoPusher, type PushDevicesClient, type PushNotice, type PushOutcome, type UndeliveredPush } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const SITE = "https://two42.example";
const at = (days: number, hours = 0) => new Date(NOW.getTime() + days * DAY + hours * 60 * 60 * 1000).toISOString();
const church = (id: string): Org => ({ id, name: id, timezone: "America/New_York", branding: null, org_email_domains: [] });
const when = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York",
  });

let nextChange = 0;
/** One changed answer: on `date`, or on every date with `date` null and `changes` given. */
const tell = (
  person: string,
  was: AnswerState,
  became: AnswerState,
  over: Partial<ClaimedTell> = {},
): ClaimedTell => ({
  change: ++nextChange,
  event: "potluck",
  date: "d1",
  person,
  save: `save-${nextChange}`,
  known: false,
  notice: null,
  pushed: false,
  changes: { [over.date ?? "d1"]: [was, became] },
  ...over,
});
const every = (person: string, changes: ClaimedTell["changes"], over: Partial<ClaimedTell> = {}) =>
  tell(person, "none", "none", { ...over, date: null, changes });

const EVENTS = [
  { id: "potluck", group: "g1", title: "Potluck", repeats: false, next: null },
  { id: "weekly", group: "g2", title: "Bible study", repeats: true, next: date("weekly", "w1", 1) },
];
function date(event: string, day: string, days: number, over = {}) {
  return { event, date: day, edited: null, title: event === "weekly" ? "Bible study" : "Potluck", starts_at: at(days), ends_at: at(days, 2), ...over };
}
const PEOPLE = ["ava", "ben", "cal", "dot"].map((id) => ({
  id,
  first_name: id[0].toUpperCase() + id.slice(1),
  last_name: "Stone",
  preferred_name: null,
  suffix: null,
  hidden: id === "dot",
}));

const host = (tells: ClaimedTell[], over: Partial<ClaimedHost> = {}): ClaimedHost => ({
  host_id: "lee",
  email: "lee@example.test",
  can_push: true,
  can_email: true,
  tells,
  people: PEOPLE,
  events: EVENTS,
  dates: [date("potluck", "d1", 3), date("weekly", "w1", 1), date("weekly", "w2", 8), date("weekly", "w3", 15, { edited: "moved", title: "Bible study outside" })],
  ...over,
});

const TOTALS: AnswerTotals = { going: 2, maybe: 0, cant_go: 1, no_reply: 4, adults: 3, kids: 1 };

interface Emailed {
  key: string;
  org: string;
  payload: Record<string, unknown>;
  expires: string;
}

/** Hands out each claim in turn and keeps what was called; `gone` names notices whose rows were dropped since. */
function database(claims: ClaimedHost[][], opts: { partial?: boolean; fail?: string } = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const emails: Emailed[] = [];
  const told = new Set<string>();
  const client: AnswerNoticesClient = {
    rpc(fn, args) {
      calls.push([fn, args]);
      const answer = (data: unknown) => Promise.resolve({ data, error: null });
      if (fn === opts.fail) return Promise.resolve({ data: null, error: { message: "refused" } });
      if (fn === "event_answer_claim") return answer(claims.shift() ?? []);
      if (fn === "event_answer_stamp") return answer(!opts.partial);
      if (fn === "event_answer_totals") return answer([TOTALS]);
      if (fn === "event_answer_settle") {
        told.add(args._notice_id as string);
        if (args._payload && !emails.some((e) => e.key === args._notice_id)) {
          emails.push({
            key: args._notice_id as string,
            org: args._org_id,
            payload: args._payload as Record<string, unknown>,
            expires: args._expires_at as string,
          });
        }
        return answer(true);
      }
      return answer(null);
    },
  };
  const named = (fn: string) => calls.filter(([name]) => name === fn).map(([, args]) => args);
  return { client, calls, emails, told, named };
}

function phones(outcome: PushOutcome | Error | ((n: PushNotice) => PushOutcome) = "reached") {
  const pushes: PushNotice[] = [];
  const switches: Array<string | null> = [];
  const pusher: AnswerNoticesDeps["pusher"] = {
    pushEach: (_org, toggle, notices) => {
      if (outcome instanceof Error) return Promise.reject(outcome);
      pushes.push(...notices);
      switches.push(toggle);
      return Promise.resolve(notices.map((n) => (typeof outcome === "function" ? outcome(n) : outcome)));
    },
  };
  return { pusher, pushes, switches };
}

const deps = (pusher: AnswerNoticesDeps["pusher"], over: Partial<AnswerNoticesDeps> = {}): AnswerNoticesDeps => ({
  now: NOW,
  pusher,
  remainingMs: () => 60_000,
  siteUrl: SITE,
  email: () => ({
    each: (to, content) => ({ to, ...content }),
    summary: (to, content) => ({ to, ...content }),
  }),
  ...over,
});

const each = async (h: ClaimedHost, outcome: Parameters<typeof phones>[0] = "reached") => {
  const db = database([[h]]);
  const phone = phones(outcome);
  const run = await runEachAnswerNotices(db.client, [church("a")], deps(phone.pusher));
  return { ...db, ...phone, run };
};
const daily = async (h: ClaimedHost, outcome: Parameters<typeof phones>[0] = "reached") => {
  const db = database([[h]]);
  const phone = phones(outcome);
  const run = await runDailyAnswerNotices(db.client, [church("a")], deps(phone.pusher));
  return { ...db, ...phone, run };
};
const KINDS = { each, daily };
const netOf = (tells: ClaimedTell[]) => netAnswers(tells).map((a) => [a.person, a.date, a.was, a.now]);

// ── What changes come to ─────────────────────────────────────────────────────

Deno.test("several changes come to the last answer against the first, and one that is back is left out", () => {
  assertEquals(netOf([tell("ava", "none", "yes"), tell("ava", "yes", "maybe")]), [["ava", "d1", null, "maybe"]]);
  assertEquals(netOf([tell("ava", "yes", "maybe"), tell("ava", "maybe", "no")]), [["ava", "d1", "yes", "no"]]);
  assertEquals(netOf([tell("ava", "yes", "maybe"), tell("ava", "maybe", "yes")]), []);
  assertEquals(netOf([tell("ava", "waiting", "yes")]), [["ava", "d1", "waiting", "yes"]]);
});

Deno.test("what a host saved is what they know, and is told only when someone changes it after", () => {
  assertEquals(netOf([tell("ava", "none", "yes", { known: true })]), []);
  assertEquals(netOf([tell("ava", "none", "yes", { known: true }), tell("ava", "yes", "no")]), [["ava", "d1", "yes", "no"]]);
  // Back to what the host was last told, but not to what they then saved.
  assertEquals(
    netOf([tell("ava", "yes", "no", { known: true }), tell("ava", "no", "yes")]),
    [["ava", "d1", "no", "yes"]],
  );
});

Deno.test("an answer for every date is one answer, whatever dates it changed, and waiting reads as Going", () => {
  assertEquals(
    netOf([every("ava", { w1: ["none", "yes"], w2: ["none", "waiting"], w3: ["none", "yes"] })]),
    [["ava", null, null, "yes"]],
  );
  assertEquals(netOf([every("ava", { w1: ["yes", "no"], w2: ["waiting", "no"] })]), [["ava", null, "yes", "no"]]);
  // Not the same before on every date, so there is no one answer it was.
  assertEquals(netOf([every("ava", { w1: ["yes", "no"], w2: ["maybe", "no"] })]), [["ava", null, null, "no"]]);
  assertEquals(netOf([every("ava", { w1: ["yes", "none"], w2: ["yes", "none"] })]), [["ava", null, "yes", "none"]]);
});

Deno.test("an answer for one date folds into a later one for every date, and stays apart from an earlier one", () => {
  const one = (was: AnswerState, became: AnswerState) => tell("ava", was, became, { event: "weekly", date: "w1" });
  const all = (changes: ClaimedTell["changes"]) => every("ava", changes, { event: "weekly" });
  assertEquals(
    netOf([one("none", "maybe"), all({ w1: ["maybe", "yes"], w2: ["none", "yes"] })]),
    [["ava", null, null, "yes"]],
  );
  assertEquals(
    netOf([all({ w1: ["none", "yes"], w2: ["none", "yes"] }), one("yes", "no")]),
    [["ava", null, null, "yes"], ["ava", "w1", null, "no"]],
  );
  assertEquals(netOf([all({ w1: ["none", "yes"] }), all({ w1: ["yes", "none"] })]), []);
});

Deno.test("an answer for one date that a later every-date save left alone keeps its own line", () => {
  const kept = (every_: AnswerState, one: AnswerState) => {
    const single = tell("ava", every_, one, { event: "weekly", date: "w2" });
    const cleared = every("ava", { w1: [every_, "none"], w3: [every_, "none"] }, { event: "weekly" });
    const net = netAnswers([single, cleared]);
    // Each change belongs to one notice.
    assertEquals(net.map((a) => a.changes), [[cleared.change], [single.change]]);
    return net.map((a) => [a.date, a.was, a.now]);
  };
  assertEquals(kept("yes", "no"), [[null, "yes", "none"], ["w2", "yes", "no"]]);
  assertEquals(kept("no", "yes"), [[null, "no", "none"], ["w2", "no", "yes"]]);
});

Deno.test("an every-date answer with no changed date still to come leaves the other answers to speak", () => {
  const one = tell("ava", "none", "yes", { event: "weekly", date: "w2" });
  assertEquals(netOf([one, every("ava", {}, { event: "weekly" })]), [["ava", "w2", null, "yes"]]);
  assertEquals(
    netOf([every("ava", { w2: ["none", "no"] }, { event: "weekly" }), every("ava", {}, { event: "weekly" })]),
    [["ava", null, null, "no"]],
  );
});

// ── Push or email, for both kinds ────────────────────────────────────────────

for (const [kind, run] of Object.entries(KINDS)) {
  Deno.test(`${kind}: a host a push reaches gets no email`, async () => {
    const { pushes, switches, emails, told, run: r } = await run(host([tell("ava", "none", "yes")]));
    assertEquals([pushes.length, emails.length, told.size], [1, 0, 1]);
    assertEquals([r.summary.notices, r.summary.emailsQueued], [1, 0]);
    // Past the switches on the phone: the host's Push switch for answers is already read.
    assertEquals(switches, [null]);
  });

  for (const outcome of ["unknown", "refused", "gone", "no_phone"] as const) {
    Deno.test(`${kind}: a push that comes to ${outcome} goes by email, once, when the host has Email on`, async () => {
      const on = await run(host([tell("ava", "none", "yes")]), outcome);
      assertEquals([on.pushes.length, on.emails.length, on.told.size], [1, 1, 1]);
      assertEquals(on.emails[0].payload.to, "lee@example.test");
      const off = await run(host([tell("ava", "none", "yes")], { can_email: false }), outcome);
      // Told all the same: it never goes later.
      assertEquals([off.pushes.length, off.emails.length, off.told.size], [1, 0, 1]);
    });
  }

  Deno.test(`${kind}: with Push off and Email on, only the email goes`, async () => {
    const { pushes, emails, named } = await run(host([tell("ava", "none", "yes")], { can_push: false }));
    assertEquals([pushes.length, emails.length], [0, 1]);
    assertEquals(named("event_answer_stamp").map((a) => a._is_push), [false]);
  });

  Deno.test(`${kind}: with both off nothing goes, now or later`, async () => {
    const { pushes, emails, told } = await run(host([tell("ava", "none", "yes")], { can_push: false, can_email: false }));
    assertEquals([pushes.length, emails.length, told.size], [0, 0, 1]);
  });

  for (const [name, outcome] of [["never asked of Expo", "unsent"], ["whose phones could not be read", new Error("read failed")]] as const) {
    Deno.test(`${kind}: a push ${name} is handed back whole, with no email in its place`, async () => {
      const { emails, told, named, run: r } = await run(host([tell("ava", "none", "yes")]), outcome);
      assertEquals([emails.length, told.size, r.summary.notices], [0, 0, 0]);
      assertEquals(named("event_answer_release").length, 1);
      // Claiming that host again at once would only find the same.
      assertEquals(named("event_answer_claim").map((a) => a._skip_hosts).at(-1), ["lee"]);
    });
  }

  Deno.test(`${kind}: what the host was told before stays with the notice until it goes`, async () => {
    const over = { event: "weekly" };
    const tells = [
      every("ava", { w1: ["none", "yes"] }, over),
      tell("ava", "yes", "no", { ...over, date: "w1" }),
      every("ava", { w1: ["no", "no"] }, over),
    ];
    const { named, pushes } = await run(host(tells), "unsent");
    assertEquals(named("event_answer_drop"), []);
    assertEquals(pushes.length, 1);
    assertEquals([...named("event_answer_stamp")[0]._change_ids as number[]].sort(), tells.map((t) => t.change).sort());
  });

  Deno.test(`${kind}: a notice is stamped before its push goes`, async () => {
    const order: string[] = [];
    const db = database([[host([tell("ava", "none", "yes")])]]);
    const rpc = db.client.rpc.bind(db.client);
    db.client.rpc = (fn, args) => (order.push(fn), rpc(fn, args));
    const pusher = { pushEach: (_o: string, _t: unknown, n: PushNotice[]) => (order.push("push"), Promise.resolve(n.map(() => "reached" as const))) };
    if (kind === "each") await runEachAnswerNotices(db.client, [church("a")], deps(pusher));
    else await runDailyAnswerNotices(db.client, [church("a")], deps(pusher));
    assertEquals(order.filter((s) => !/claim|totals|take_back/.test(s)), ["event_answer_stamp", "push", "event_answer_settle"]);
  });

  Deno.test(`${kind}: what an earlier firing may have pushed goes by email or not at all`, async () => {
    const stopped = () => [tell("ava", "none", "yes", { pushed: true, notice: "n-1" })];
    const on = await run(host(stopped()));
    assertEquals([on.pushes.length, on.emails.length], [0, 1]);
    const off = await run(host(stopped(), { can_email: false }));
    assertEquals([off.pushes.length, off.emails.length], [0, 0]);
    // Not handed out a third time: told, or dropped.
    assertEquals(off.told.size + off.named("event_answer_drop").length, 1);
  });

  Deno.test(`${kind}: a push Expo took and no phone got goes by email after the receipts`, async () => {
    const { run: r, pushes, emails } = await run(host([tell("ava", "none", "yes")]));
    const undelivered: UndeliveredPush[] = [{ notice: pushes[0], outcome: "refused" }];
    await r.settleLate(undelivered);
    assertEquals([emails.length, r.summary.emailsQueued], [1, 1]);
    const off = await run(host([tell("ava", "none", "yes")], { can_email: false }));
    await off.run.settleLate([{ notice: off.pushes[0], outcome: "gone" }]);
    assertEquals(off.emails.length, 0);
  });

  Deno.test(`${kind}: a notice part of which was dropped since the claim does not go`, async () => {
    const db = database([[host([tell("ava", "none", "yes")])]], { partial: true });
    const phone = phones();
    if (kind === "each") await runEachAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    else await runDailyAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    assertEquals([phone.pushes.length, db.emails.length, db.named("event_answer_release").length], [0, 0, 1]);
  });

  Deno.test(`${kind}: an answer back where it was, and one the host saved, send nothing and are dropped`, async () => {
    const tells = [tell("ava", "yes", "maybe"), tell("ava", "maybe", "yes"), tell("ben", "none", "yes", { known: true })];
    const { pushes, emails, named } = await run(host(tells));
    assertEquals([pushes.length, emails.length], [0, 0]);
    assertEquals(named("event_answer_drop").map((a) => a._change_ids), [tells.map((t) => t.change)]);
  });

  Deno.test(`${kind}: every call names the church it is for, and one church's failure leaves the next alone`, async () => {
    // The empty page is where the first church's run ends.
    const db = database([[host([tell("ava", "none", "yes")])], [], [host([tell("ben", "none", "yes")])]]);
    const phone = phones("no_phone");
    const orgs = [church("a"), church("b")];
    if (kind === "each") await runEachAnswerNotices(db.client, orgs, deps(phone.pusher));
    else await runDailyAnswerNotices(db.client, orgs, deps(phone.pusher));
    assert(db.calls.every(([, args]) => args._org_id === "a" || args._org_id === "b"));
    assertEquals(db.emails.map((e) => e.org), ["a", "b"]);

    const broken = database([], { fail: "event_answer_claim" });
    const run = kind === "each"
      ? await runEachAnswerNotices(broken.client, orgs, deps(phone.pusher))
      : await runDailyAnswerNotices(broken.client, orgs, deps(phone.pusher));
    assertEquals(run.summary.failed.map((f) => f.org), ["a", "b"]);
  });

  Deno.test(`${kind}: out of time, nothing is claimed`, async () => {
    const db = database([[host([tell("ava", "none", "yes")])]]);
    const late = deps(phones().pusher, { remainingMs: () => 0 });
    if (kind === "each") await runEachAnswerNotices(db.client, [church("a")], late);
    else await runDailyAnswerNotices(db.client, [church("a")], late);
    assertEquals(db.calls, []);
  });

  Deno.test(`${kind}: a short page, a host with nothing left and one handed back don't end the run`, async () => {
    const db = database([
      [host([tell("ava", "none", "yes")], { host_id: "h1" }), host([], { host_id: "h2", people: [], events: [], dates: [] })],
      [host([], { host_id: "h3", people: [], events: [], dates: [] })],
      [host([tell("ava", "none", "yes")], { host_id: "h4" })],
    ]);
    const phone = phones((n) => (n.profileId === "h1" ? "unsent" : "reached"));
    if (kind === "each") await runEachAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    else await runDailyAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    assertEquals(phone.pushes.map((p) => p.profileId), ["h1", "h4"]);
    assertEquals([db.told.size, db.named("event_answer_claim").length], [1, 4]);
  });

  Deno.test(`${kind}: a push every phone refuses in its receipt goes by email, through the pusher the jobs use`, async () => {
    const rows = [{ id: "d1", profile_id: "lee", expo_push_token: "ExponentPushToken[lee]" }];
    const chain = (after = false): Record<string, unknown> => ({
      eq: () => chain(after),
      in: () => chain(after),
      order: () => chain(after),
      limit: () => chain(after),
      gt: () => chain(true),
      select: () => Promise.resolve({ data: rows, error: null }),
      then: (done: (answer: unknown) => unknown) => Promise.resolve({ data: after ? [] : rows, error: null }).then(done),
    });
    const devices = { from: () => ({ select: () => chain(), delete: () => chain() }) } as unknown as PushDevicesClient;
    const run = async (receipt: unknown) => {
      const pusher = createExpoPusher(devices, {
        fetch: ((url: string) =>
          Promise.resolve(Response.json({
            data: url.includes("getReceipts") ? { t1: receipt } : [{ status: "ok", id: "t1" }],
          }))) as unknown as typeof fetch,
      });
      const db = database([[host([tell("ava", "none", "yes")])]]);
      const answers = kind === "each"
        ? await runEachAnswerNotices(db.client, [church("a")], deps(pusher))
        : await runDailyAnswerNotices(db.client, [church("a")], deps(pusher));
      assertEquals(db.emails.length, 0);
      const summary = await finishAnswerNotices(answers, pusher);
      return [db.emails.length, summary.emailsQueued];
    };
    assertEquals(await run({ status: "error", details: { error: "DeviceNotRegistered" } }), [1, 1]);
    assertEquals(await run({ status: "ok" }), [0, 0]);
  });

  Deno.test(`${kind}: a full page of hosts is followed by another claim`, async () => {
    const page = Array.from({ length: HOST_PAGE }, (_, i) => host([tell("ava", "none", "yes")], { host_id: `h${i}` }));
    const db = database([page, [host([tell("ava", "none", "yes")])]]);
    const phone = phones();
    if (kind === "each") await runEachAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    else await runDailyAnswerNotices(db.client, [church("a")], deps(phone.pusher));
    assertEquals([db.named("event_answer_claim").length, phone.pushes.length], [3, HOST_PAGE + 1]);
  });
}

// ── Each answer ──────────────────────────────────────────────────────────────

Deno.test("each answer: a new and then a changed answer are a notice each", async () => {
  const first = await each(host([tell("ava", "none", "yes")]));
  const second = await each(host([tell("ava", "yes", "no")]));
  assertEquals(first.pushes.map((p) => [p.title, p.body]), [["Potluck", `Ava Stone is going on ${when(at(3))}.`]]);
  assertEquals(second.pushes.map((p) => p.body), [`Ava Stone can't go on ${when(at(3))}.`]);
});

Deno.test("each answer: one save for three people is one notice, and a hidden one of them has their own", async () => {
  const save = { save: "s" };
  const three = await each(host(["ava", "ben", "cal"].map((p) => tell(p, "none", "yes", save))));
  assertEquals(three.pushes.map((p) => p.body), [`Ava Stone and 2 others are going on ${when(at(3))}.`]);
  const hidden = await each(host(["ava", "ben", "dot"].map((p) => tell(p, "none", "yes", save))));
  assertEquals(hidden.pushes.map((p) => p.body), [
    `Ava Stone and Ben Stone are going on ${when(at(3))}.`,
    `Dot Stone is going on ${when(at(3))}.`,
  ]);
});

Deno.test("each answer: people whose answer became a different one have a notice of their own", async () => {
  const { pushes } = await each(host([
    tell("ava", "none", "yes", { save: "s" }),
    tell("ben", "none", "waiting", { save: "s" }),
  ]));
  assertEquals(pushes.map((p) => p.body), [
    `Ava Stone is going on ${when(at(3))}.`,
    `Ben Stone joined the waiting list for ${when(at(3))}.`,
  ]);
});

Deno.test("each answer: the push and the email say the same line and open the same page", async () => {
  const cases: Array<[ClaimedTell, string, Record<string, unknown>, string]> = [
    [
      tell("ava", "none", "yes"),
      "/g/g1/calendar/potluck",
      { groupId: "g1", eventId: "potluck" },
      "New answer to Potluck",
    ],
    [
      tell("ava", "none", "yes", { event: "weekly", date: "w2", changes: { w2: ["none", "yes"] } }),
      `/g/g2/calendar/weekly?occurrence=${encodeURIComponent(at(8))}`,
      { groupId: "g2", eventId: "weekly", occurrence: at(8) },
      "New answer to Bible study",
    ],
    // A date edited on its own opens its own page.
    [
      tell("ava", "none", "yes", { event: "weekly", date: "w3", changes: { w3: ["none", "yes"] } }),
      "/g/g2/calendar/moved",
      { groupId: "g2", eventId: "moved" },
      "New answer to Bible study outside",
    ],
    // Every date opens the next one.
    [
      every("ava", { w1: ["none", "yes"], w2: ["none", "yes"] }, { event: "weekly" }),
      `/g/g2/calendar/weekly?occurrence=${encodeURIComponent(at(1))}`,
      { groupId: "g2", eventId: "weekly", occurrence: at(1) },
      "New answer to Bible study",
    ],
  ];
  for (const [change, path, data, subject] of cases) {
    const { pushes, emails } = await each(host([change]), "no_phone");
    assertEquals<unknown>(pushes[0].data, { kind: "event_reminder", ...data });
    assertEquals(emails[0].payload, { to: "lee@example.test", subject, line: pushes[0].body, eventUrl: `${SITE}${path}` });
  }
});

Deno.test("each answer: an email never waits past the end of the date it is about", async () => {
  const soon = host([tell("ava", "none", "yes")], { dates: [date("potluck", "d1", 0)] });
  assertEquals((await each(soon, "no_phone")).emails[0].expires, soon.dates[0].ends_at);
  const over = host([tell("ava", "none", "yes")], { dates: [{ ...date("potluck", "d1", 0), ends_at: at(0, -1) }] });
  assertEquals((await each(over, "no_phone")).emails, []);
});

Deno.test("each answer: a stopped notice and a newer answer stay two", async () => {
  const { pushes, emails } = await each(host([
    tell("ava", "none", "yes", { pushed: true, notice: "n-1" }),
    tell("ben", "none", "no"),
  ]));
  assertEquals(pushes.map((p) => p.body), [`Ben Stone can't go on ${when(at(3))}.`]);
  assertEquals(emails.map((e) => e.payload.line), [`Ava Stone is going on ${when(at(3))}.`]);
});

Deno.test("each answer: a stopped notice says nothing of an answer given again since", async () => {
  const stopped = { pushed: true, notice: "n-1", save: "s" };
  const tells = [
    tell("ava", "none", "yes", stopped),
    tell("ben", "none", "yes", stopped),
    tell("ava", "yes", "maybe"),
  ];
  const { pushes, emails, named } = await each(host(tells));
  assertEquals(pushes.map((p) => p.body), [`Ava Stone might go on ${when(at(3))}.`]);
  assertEquals(emails.map((e) => e.payload.line), [`Ben Stone is going on ${when(at(3))}.`]);
  assertEquals(named("event_answer_drop").map((a) => a._change_ids), [[tells[0].change]]);
  // Another date answered since leaves it standing.
  const weekly = (day: string, became: AnswerState, over = {}) => tell("ava", "none", became, { event: "weekly", date: day, ...over });
  const apart = await each(host([weekly("w1", "yes", stopped), weekly("w2", "no")]));
  assertEquals([apart.pushes.length, apart.emails.length], [1, 1]);
});

Deno.test("each answer: with no date left to open, an every-date answer is dropped", async () => {
  const events = EVENTS.map((e) => ({ ...e, next: null }));
  const { pushes, named } = await each(host([every("ava", {}, { event: "weekly" })], { events }));
  assertEquals([pushes.length, named("event_answer_drop").length], [0, 1]);
});

// ── Once a day ───────────────────────────────────────────────────────────────

Deno.test("once a day: one event shows counts, names nobody, and opens the earliest date it covers", async () => {
  const weekly = (person: string, day: string, became: AnswerState) =>
    tell(person, "none", became, { event: "weekly", date: day, changes: { [day]: ["none", became] } });
  const { pushes } = await daily(host([
    weekly("ava", "w3", "yes"),
    weekly("ben", "w2", "no"),
    every("cal", { w1: ["none", "yes"], w2: ["none", "yes"] }, { event: "weekly" }),
  ]));
  assertEquals(pushes.map((p) => [p.title, p.body]), [["Bible study", "3 new answers: 2 going, 1 can't go"]]);
  assertEquals<unknown>(pushes[0].data, { kind: "event_reminder", groupId: "g2", eventId: "weekly", occurrence: at(8) });
});

Deno.test("once a day: with only every-date answers it opens the next date", async () => {
  const { pushes, emails } = await daily(host([every("cal", { w1: ["none", "yes"] }, { event: "weekly" })]), "no_phone");
  assertEquals<unknown>(pushes[0].data, { kind: "event_reminder", groupId: "g2", eventId: "weekly", occurrence: at(1) });
  const [event] = (emails[0].payload as unknown as { events: Array<{ eventUrl: string }> }).events;
  assertEquals(event.eventUrl, `${SITE}/g/g2/calendar/weekly?occurrence=${encodeURIComponent(at(1))}`);
});

Deno.test("once a day: two events are one push, which names and opens the one with the earliest date", async () => {
  const { pushes, emails, named } = await daily(host([
    tell("ava", "none", "yes"),
    tell("ben", "none", "yes", { event: "weekly", date: "w1", changes: { w1: ["none", "yes"] } }),
  ]), "refused");
  assertEquals(pushes.map((p) => [p.title, p.body]), [["New answers to your events", "Bible study and 1 other event"]]);
  assertEquals<unknown>(pushes[0].data, { kind: "event_reminder", groupId: "g2", eventId: "weekly", occurrence: at(1) });
  assertEquals(named("event_answer_stamp").length, 1);
  assertEquals(emails.length, 1);
  assertEquals(emails[0].payload.subject, "New answers to your events");
});

Deno.test("once a day: the email lists each answer under its date, with the totals as they are now", async () => {
  const { emails, named } = await daily(host([
    tell("ben", "yes", "no", { event: "weekly", date: "w2", changes: { w2: ["yes", "no"] } }),
    tell("dot", "none", "waiting", { event: "weekly", date: "w2", changes: { w2: ["none", "waiting"] } }),
    every("ava", { w1: ["none", "yes"], w2: ["none", "waiting"] }, { event: "weekly" }),
  ]), "no_phone");
  assertEquals(emails[0].payload, {
    to: "lee@example.test",
    subject: "New answers to Bible study",
    events: [{
      eventUrl: `${SITE}/g/g2/calendar/weekly?occurrence=${encodeURIComponent(at(8))}`,
      dates: [
        {
          heading: "Bible study, every date",
          rows: ["Ava Stone: Going"],
          totals: `On ${when(at(1))}: 2 going · 1 can't go · 4 no reply yet`,
          headCounts: "3 adults · 1 kid",
        },
        {
          heading: `Bible study, ${when(at(8))}`,
          rows: ["Ben Stone: Can't go (was Going)", "Dot Stone: Waiting list"],
          totals: "2 going · 1 can't go · 4 no reply yet",
          headCounts: "3 adults · 1 kid",
        },
      ],
    }],
  });
  assertEquals(named("event_answer_totals").map((a) => [a._event_id, a._date]), [["weekly", "w1"], ["weekly", "w2"]]);
});

Deno.test("once a day: the last summary's emails still waiting are taken back before the claim, up to the same cut-off", async () => {
  const { calls } = await daily(host([tell("ava", "none", "yes")]));
  const cutOff = cycleStart(NOW).toISOString();
  assertEquals(calls.slice(0, 2).map(([fn, args]) => [fn, args._before]), [
    ["event_answer_email_take_back", cutOff],
    ["event_answer_claim", cutOff],
  ]);
});

Deno.test("once a day: every firing of a day cuts off at 15:00 UTC, so a later one sends no second summary", async () => {
  for (const firing of ["15:00:04", "16:00:04", "17:00:04"]) {
    const db = database([]);
    await runDailyAnswerNotices(db.client, [church("a")], deps(phones().pusher, { now: new Date(`2026-03-10T${firing}Z`) }));
    assertEquals(db.calls.map(([fn, args]) => [fn, args._before]), [
      ["event_answer_email_take_back", "2026-03-10T15:00:00.000Z"],
      ["event_answer_claim", "2026-03-10T15:00:00.000Z"],
    ]);
  }
});

Deno.test("once a day: after a firing that stopped, a host with Email on gets all of it in one email", async () => {
  const tells = () => [tell("ava", "none", "yes", { pushed: true, notice: "n-1" }), tell("ben", "none", "no")];
  const on = await daily(host(tells()));
  assertEquals([on.pushes.length, on.emails.length], [0, 1]);
  const rows = (on.emails[0].payload as unknown as { events: Array<{ dates: Array<{ rows: string[] }> }> }).events[0].dates[0].rows;
  assertEquals(rows, ["Ava Stone: Going", "Ben Stone: Can't go"]);
  const off = await daily(host(tells(), { can_email: false }));
  assertEquals(off.pushes.map((p) => p.body), ["1 new answer: 1 can't go"]);
});

Deno.test("once a day: totals that can't be read fail that host alone, untold", async () => {
  const db = database([[host([tell("ava", "none", "yes")])]], { fail: "event_answer_totals" });
  const phone = phones();
  const run = await runDailyAnswerNotices(db.client, [church("a")], deps(phone.pusher));
  assertEquals([phone.pushes.length, db.told.size, run.summary.failedItems.length], [0, 0, 1]);
});
