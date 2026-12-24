// The event notice run against a recording fake: the org every chain and call
// carries, who gets the push, the email, both or nothing, and how the sent
// record, the time budget and each service's answer decide what goes out.

import { assertEquals } from "jsr:@std/assert@1";
import { logged } from "./logged.ts";
import { selected } from "./selected.ts";
import type { ReminderEventRow } from "../_shared/event-reminder-due.ts";
import {
  CLAIM_PAGE,
  type EventNotice,
  eventPushNotice,
  type EventRemindersClient,
  type NoticeClaimRow,
  runEventReminders,
  runsDatesMode,
} from "../_shared/event-reminders.ts";
import type { PushNotice, PushOutcome, UndeliveredPush } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";

const church = (id: string): Org => ({
  id,
  name: id,
  timezone: "America/Chicago",
  branding: null,
  org_email_domains: [],
});

const NOW = new Date("2026-11-05T15:00:00Z");

const event = (id: string, hoursAhead: number, rest: Partial<ReminderEventRow> = {}): ReminderEventRow => ({
  id,
  group_id: "g1",
  title: `Event ${id}`,
  location: null,
  start_time: new Date(NOW.getTime() + hoursAhead * 3_600_000).toISOString(),
  recurrence_frequency: null,
  recurrence_interval: 1,
  recurrence_end_mode: null,
  recurrence_count: null,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  is_cancelled: false,
  date_cancelled_at: null,
  cancel_placeholder: false,
  reminder_days_before: 1,
  is_rsvp_enabled: true,
  reply_by: null,
  ...rest,
});

/** A person with every event switch of both channels on, unless said otherwise. */
const claim = (profile_id: string, rest: Partial<NoticeClaimRow> = {}): NoticeClaimRow => ({
  profile_id,
  message: "reminder",
  email: `${profile_id}@example.test`,
  first_name: profile_id,
  preferred_name: null,
  about: [],
  was_pushed: false,
  push_reminders: true,
  email_reminders: true,
  push_requests: true,
  email_requests: true,
  ...rest,
});
const SAM = [{ id: "sam", name: "Sam" }];

interface Recorded {
  table?: string;
  rpc?: string;
  filters: string[];
  values?: Record<string, unknown>;
  args?: Record<string, unknown>;
}

interface FakeOptions {
  /** Per org, the rows the single-event read returns. */
  events?: Record<string, ReminderEventRow[]>;
  /** Per org, events past the horizon whose reply-by date is inside it. */
  closing?: Record<string, ReminderEventRow[]>;
  /** Per org, rows only a read by id returns: series starting past the horizon. */
  byId?: Record<string, ReminderEventRow[]>;
  /** Per org, the groups that are off. */
  groupsOff?: Record<string, string[]>;
  /** Per event id, what each claim call returns in turn; an Error is a refused call. */
  claims?: Record<string, Array<NoticeClaimRow[] | Error>>;
  failEvents?: boolean;
  failGroupSettings?: boolean;
  failSettle?: boolean;
  /** Events deleted after their claim: a settle matches none of their rows. */
  deletedEvents?: string[];
  /** Per event id, what each check of the date answers in turn; on once they run out. */
  dateOn?: Record<string, Array<boolean | Error>>;
}

function fakeClient(options: FakeOptions = {}) {
  const queries: Recorded[] = [];
  const checks = new Map(Object.entries(options.dateOn ?? {}).map(([id, answers]) => [id, [...answers]]));
  const claims = new Map(Object.entries(options.claims ?? {}).map(([id, calls]) => [id, [...calls]]));

  function from(table: string) {
    const recorded: Recorded = { table, filters: [] };
    queries.push(recorded);
    const filter = (text: string) => {
      recorded.filters.push(text);
      return chain;
    };
    let columns = "";
    const chain = {
      select: (names: string) => {
        columns = names;
        return chain;
      },
      update: (values: Record<string, unknown>) => {
        recorded.values = values;
        return chain;
      },
      eq: (column: string, value: unknown) => filter(`${column}=${String(value)}`),
      is: (column: string, value: null) => filter(`${column} is ${String(value)}`),
      not: (column: string, operator: string, value: unknown) => filter(`${column} not ${operator} ${String(value)}`),
      gt: (column: string, value: string) => filter(`${column}>${value}`),
      gte: (column: string, value: string) => filter(`${column}>=${value}`),
      lte: (column: string, value: string) => filter(`${column}<=${value}`),
      in: (column: string, values: readonly unknown[]) => filter(`${column} in ${JSON.stringify(values)}`),
      order: () => chain,
      range: () => chain,
      then(resolve: (v: unknown) => unknown) {
        const org = recorded.filters.find((f) => f.startsWith("org_id="))?.slice("org_id=".length) ?? "";
        if (table === "events") {
          if (options.failEvents) return resolve({ data: null, error: { message: "events refused", code: "42501" } });
          const ids = recorded.filters.find((f) => f.startsWith("id in "))?.slice("id in ".length);
          if (ids) {
            const wanted = JSON.parse(ids) as string[];
            return resolve({ data: selected((options.byId?.[org] ?? []).filter((row) => wanted.includes(row.id)), columns), error: null });
          }
          const single = recorded.filters.includes("recurrence_frequency is null");
          if (recorded.filters.some((f) => f.startsWith("reply_by>"))) {
            return resolve({ data: selected(options.closing?.[org] ?? [], columns), error: null });
          }
          return resolve({ data: selected(single ? options.events?.[org] ?? [] : [], columns), error: null });
        }
        if (table === "group_settings") {
          if (options.failGroupSettings) return resolve({ data: null, error: { message: "settings refused", code: "57014" } });
          return resolve({ data: selected((options.groupsOff?.[org] ?? []).map((group_id) => ({ group_id })), columns), error: null });
        }
        if (options.failSettle) return resolve({ data: null, error: { message: "settle refused" } });
        const event = recorded.filters.find((f) => f.startsWith("event_id="))?.slice("event_id=".length) ?? "";
        const ids = recorded.filters.find((f) => f.startsWith("profile_id in "))?.slice("profile_id in ".length);
        const matched = options.deletedEvents?.includes(event) ? [] : JSON.parse(ids ?? "[]") as string[];
        return resolve({ data: selected(matched.map((profile_id) => ({ profile_id })), columns), error: null });
      },
    };
    return chain;
  }

  const client = {
    from,
    rpc(fn: string, args: Record<string, unknown>) {
      queries.push({ rpc: fn, args, filters: [] });
      if (fn === "event_date_is_on") {
        const on = checks.get(args._event_id as string)?.shift() ?? true;
        return Promise.resolve(
          on instanceof Error ? { data: null, error: { message: on.message } } : { data: on, error: null },
        );
      }
      const next = claims.get(args._event_id as string)?.shift() ?? [];
      return Promise.resolve(
        next instanceof Error ? { data: null, error: { message: next.message } } : { data: next, error: null },
      );
    },
  } as unknown as EventRemindersClient;

  return { client, queries };
}

/** `phones` answers each push by person: no_phone unless named. */
function deps(
  opts: {
    outcomes?: Array<SendOutcome | Error>;
    phones?: Record<string, PushOutcome>;
    pushError?: Error;
    /** People whose push the receipts say reached nobody. */
    undelivered?: Record<string, UndeliveredPush["outcome"]>;
    elapsed?: () => number;
  } = {},
) {
  const mailed: EventNotice[] = [];
  const pushed: Array<{ org: string; toggle: string | null; notice: PushNotice }> = [];
  const answers = [...(opts.outcomes ?? [])];
  return {
    mailed,
    pushed,
    deps: {
      now: NOW,
      elapsed: opts.elapsed ?? (() => 0),
      budgetMs: 90_000,
      receiptBudgetMs: 100_000,
      sender: () => (notice: EventNotice) => {
        mailed.push(notice);
        const answer = answers.shift() ?? "sent";
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      pusher: {
        pushEach: (org: string, toggle: string | null, notices: PushNotice[]) => {
          if (opts.pushError) return Promise.reject(opts.pushError);
          pushed.push(...notices.map((notice) => ({ org, toggle, notice })));
          return Promise.resolve(notices.map((n) => opts.phones?.[n.profileId] ?? "no_phone" as const));
        },
        finish: () =>
          Promise.resolve(pushed.flatMap(({ notice }) => {
            const outcome = opts.undelivered?.[notice.profileId];
            return outcome ? [{ notice, outcome }] : [];
          })),
      },
    },
  };
}

/** One run over one due event, and who it pushed to, mailed, settled and left for later. */
async function runOne(people: NoticeClaimRow[], opts: Parameters<typeof deps>[0] = {}, fake: FakeOptions = {}) {
  const { client, queries } = fakeClient({ events: { o: [event("e", 3)] }, claims: { e: [people] }, ...fake });
  const d = deps(opts);
  const summary = await runEventReminders(client, [church("o")], d.deps);
  const writes = settles(queries);
  const who = (key: string, isNull: boolean) =>
    writes.filter((w) => key in w.values! && (w.values![key] === null) === isNull)
      .flatMap((w) => JSON.parse(w.filters.find((f) => f.startsWith("profile_id in "))!.slice(14)) as string[]);
  return {
    summary,
    queries,
    pushed: d.pushed.map((p) => p.notice.profileId),
    bodies: d.pushed.map((p) => p.notice.body),
    toggles: d.pushed.map((p) => p.toggle),
    mailed: d.mailed.map((m) => `${m.profileId}:${m.message}${m.about.map((a) => `>${a.name}`).join("")}`),
    settled: who("sent_at", false),
    released: who("claimed_at", true),
    unpushed: who("pushed_at", true),
    reopened: who("sent_at", true),
  };
}

const settles = (queries: Recorded[]) =>
  queries
    .filter((q) => q.table === "event_reminder_sends")
    .map((q) => ({ values: q.values, filters: q.filters }));

Deno.test("every chain and every call carries the church being run", async () => {
  const { client, queries } = fakeClient({
    events: { "org-a": [event("a1", 3)], "org-b": [event("b1", 4)] },
    claims: { a1: [[claim("ann")]], b1: [[claim("bob")]] },
  });
  const { deps: d, mailed } = deps();
  const summary = await runEventReminders(client, [church("org-a"), church("org-b")], d);

  assertEquals(summary.emailsSent, 2);
  assertEquals(summary.due, 2);
  assertEquals(mailed.map((m) => `${m.orgId}:${m.date.recordEventId}:${m.profileId}`), ["org-a:a1:ann", "org-b:b1:bob"]);

  const orgOf = (q: Recorded) =>
    q.rpc ? q.args!._org_id : q.filters.find((f) => f.startsWith("org_id="))?.slice("org_id=".length);
  const firstB = queries.findIndex((q) => orgOf(q) === "org-b");
  assertEquals(queries.every((q) => orgOf(q) === "org-a" || orgOf(q) === "org-b"), true);
  assertEquals(queries.slice(0, firstB).every((q) => orgOf(q) === "org-a"), true);
  assertEquals(queries.slice(firstB).every((q) => orgOf(q) === "org-b"), true);

  const claimCall = queries.find((q) => q.rpc === "event_notice_claim" && q.args!._event_id === "b1")!;
  assertEquals(claimCall.args, {
    _org_id: "org-b",
    _event_id: "b1",
    _occurrence_date: "2026-11-05",
    _edited_id: null,
    _remind: true,
    _ask: true,
    _after: null,
    _limit: CLAIM_PAGE,
  });
});

Deno.test("a date moved earlier than its series' first date is reminded, its series read by id in the same church", async () => {
  const series = event("s", 15 * 24, { recurrence_frequency: "weekly", recurrence_end_mode: "never" });
  const moved = event("m", 3, { series_id: "s", series_occurrence_date: series.start_time });
  const { client, queries } = fakeClient({
    events: { o: [moved] },
    byId: { o: [series] },
    claims: { s: [[claim("ann")]] },
  });
  const { deps: d, mailed } = deps();
  const summary = await runEventReminders(client, [church("o")], d);

  assertEquals(summary.due, 1);
  assertEquals(mailed.map((m) => [m.date.recordEventId, m.date.replyEventId, m.date.startIso]), [
    ["s", "m", moved.start_time],
  ]);
  assertEquals(
    queries.filter((q) => q.table === "events" && q.filters.some((f) => f.startsWith("id in "))).map((q) => q.filters),
    [["org_id=o", 'id in ["s"]']],
  );
});

Deno.test("a series already read is not read again by id", async () => {
  const { client, queries } = fakeClient({ events: { o: [event("e", 3)] } });
  await runEventReminders(client, [church("o")], deps().deps);
  assertEquals(queries.some((q) => q.filters.some((f) => f.startsWith("id in "))), false);
});

Deno.test("only a body that names the dates mode runs", () => {
  assertEquals(runsDatesMode('{"mode":"dates"}'), true);
  for (const body of ["{}", "", '{"mode":"daily"}', '{"mode":', "[]", "null", '"dates"']) {
    assertEquals(runsDatesMode(body), false, body);
  }
});

Deno.test("an accepted email is settled as sent, under the date's own key and list", async () => {
  const { queries } = await runOne([claim("ann", { push_reminders: false })]);
  assertEquals(settles(queries), [{
    values: { sent_at: NOW.toISOString() },
    filters: ["org_id=o", "event_id=e", "occurrence_date=2026-11-05", "kind=reminder", 'profile_id in ["ann"]'],
  }]);
});

Deno.test("a refused email is released and never recorded as sent", async () => {
  const run = await runOne([claim("ann"), claim("bob")], { outcomes: ["retry", "sent"] });
  assertEquals([run.summary.emailsSent, run.summary.emailsFailed], [1, 1]);
  assertEquals([run.settled, run.released], [["bob"], ["ann"]]);
  assertEquals(run.summary.failedItems, []);
});

Deno.test("a second firing whose claim returns nothing sends nothing", async () => {
  const { client, queries } = fakeClient({ events: { o: [event("e", 3)] }, claims: { e: [[claim("ann")], []] } });
  const first = deps();
  await runEventReminders(client, [church("o")], first.deps);
  const second = deps();
  const summary = await runEventReminders(client, [church("o")], second.deps);
  assertEquals(first.mailed.length, 1);
  assertEquals(second.mailed.length, 0);
  assertEquals([summary.due, summary.emailsSent], [1, 0]);
  assertEquals(settles(queries).filter((q) => q.values!.sent_at).length, 1);
});

Deno.test("a group that is off makes no claim", async () => {
  const { client, queries } = fakeClient({
    events: { o: [event("e", 3), event("f", 3, { group_id: "g2" })] },
    groupsOff: { o: ["g1"] },
    claims: { e: [[claim("ann")]], f: [[claim("bob")]] },
  });
  const { deps: d, mailed } = deps();
  await runEventReminders(client, [church("o")], d);
  assertEquals(queries.filter((q) => q.rpc === "event_notice_claim").map((q) => q.args!._event_id), ["f"]);
  assertEquals(mailed.map((m) => m.profileId), ["bob"]);
  assertEquals(
    queries.find((q) => q.table === "group_settings")!.filters,
    ["org_id=o", "event_reminders_enabled=false"],
  );
});

Deno.test("the time budget stops new sends and releases what was claimed", async () => {
  let elapsed = 0;
  const { client, queries } = fakeClient({
    events: { o: [event("e", 3), event("f", 4)] },
    claims: { e: [[claim("ann"), claim("bob"), claim("cy")]], f: [[claim("dee")]] },
  });
  const { deps: d, mailed } = deps({ elapsed: () => elapsed });
  const send = d.sender;
  d.sender = () => {
    const inner = send();
    return (notice) => {
      elapsed = 90_000;
      return inner(notice);
    };
  };
  const summary = await runEventReminders(client, [church("o")], d);
  assertEquals(mailed.map((m) => m.profileId), ["ann"]);
  assertEquals(summary.budgetExhausted, true);
  assertEquals(settles(queries).slice(-2).map((s) => [s.values, s.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob","cy"]'],
  ]);
  assertEquals(queries.filter((q) => q.rpc === "event_notice_claim").length, 1, "the next date is not started");
  assertEquals(summary.failed.length + summary.failedItems.length, 0);
});

Deno.test("a rate limit stops the emails, and pushes go on to later pages, dates and churches", async () => {
  const pushOnly = { email_reminders: false };
  const first = [claim("ann"), claim("bob"), ...Array.from({ length: CLAIM_PAGE - 2 }, (_, i) => claim(`p${i}`, pushOnly))];
  const { client, queries } = fakeClient({
    events: { o: [event("e", 3), event("f", 4)], p: [event("g", 3)] },
    claims: { e: [first, [claim("cy", pushOnly)]], f: [[claim("dee", pushOnly), claim("eli")]], g: [[claim("eve", pushOnly)]] },
  });
  const reached = [...first.slice(2).map((row) => row.profile_id), "cy", "dee", "eve"];
  const { deps: d, mailed, pushed } = deps({
    outcomes: ["rate_limited"],
    phones: Object.fromEntries(reached.map((id) => [id, "reached" as const])),
  });
  const summary = await runEventReminders(client, [church("o"), church("p")], d);
  assertEquals(mailed.map((m) => m.profileId), ["ann"], "no email is tried after the limit");
  assertEquals([summary.rateLimited, summary.budgetExhausted, summary.emailsFailed, summary.emailsSent], [true, false, 0, 0]);
  const ids = (key: string) =>
    settles(queries).filter((q) => key in q.values!).flatMap((q) => JSON.parse(q.filters.at(-1)!.slice("profile_id in ".length)));
  assertEquals(ids("sent_at"), reached);
  assertEquals(ids("claimed_at"), ["ann", "bob", "eli"], "those who need an email are left for the next firing");
  for (const id of ["cy", "dee", "eve"]) assertEquals(pushed.some((p) => p.notice.profileId === id), true, id);
});

Deno.test("a refused claim fails that event and the next date still goes out", async () => {
  const { client } = fakeClient({
    events: { o: [event("e", 3), event("f", 4)] },
    claims: { e: [new Error("claim refused")], f: [[claim("dee")]] },
  });
  const { deps: d, mailed } = deps();
  const summary = await runEventReminders(client, [church("o")], d);
  assertEquals(mailed.map((m) => m.profileId), ["dee"]);
  assertEquals(summary.failedItems, [{ org: "o", item: "e", error: "event_notice_claim failed: claim refused" }]);
});

Deno.test("a sender that throws releases that person and records the event once", async () => {
  const run = await runOne([claim("ann"), claim("bob"), claim("cy")], { outcomes: [new Error("boom"), new Error("boom")] });
  assertEquals(run.summary.emailsSent, 1);
  assertEquals(run.summary.failedItems, [{ org: "o", item: "e", error: "send failed: boom" }]);
  assertEquals([run.settled, run.released], [["cy"], ["ann", "bob"]]);
});

Deno.test("a failed read fails that church and the next still runs", async () => {
  const failing = fakeClient({ failEvents: true });
  const summary = await runEventReminders(failing.client, [church("o"), church("p")], deps().deps);
  assertEquals(summary.failed.map((f) => f.org), ["o", "p"]);
  assertEquals(summary.failed[0].error, "events query (series) failed: events refused");
});

Deno.test("a failed read logs the database's code before it becomes the church's failure text", async () => {
  const events = await logged(() => runEventReminders(fakeClient({ failEvents: true }).client, [church("o")], deps().deps));
  assertEquals(events.filter((line) => line.code === "42501").map((line) => line.what), ["events query failed"]);

  const settings = fakeClient({ events: { o: [event("e", 3)] }, failGroupSettings: true });
  const lines = await logged(() => runEventReminders(settings.client, [church("o")], deps().deps));
  assertEquals(lines.filter((line) => line.code === "57014").map((line) => line.what), ["group_settings query failed"]);
});

Deno.test("a settle that fails is reported, so the firing is not a clean 200", async () => {
  const run = await runOne([claim("ann", { push_reminders: false })], {}, { failSettle: true });
  assertEquals(run.summary.failedItems, [{ org: "o", item: "e", error: "event_reminder_sends update failed: settle refused" }]);
});

Deno.test("a long list is claimed a page at a time, each page after the last person", async () => {
  const page = Array.from({ length: CLAIM_PAGE }, (_, i) => claim(`p${String(i).padStart(3, "0")}`));
  const { client, queries } = fakeClient({ events: { o: [event("e", 3)] }, claims: { e: [page, [claim("q")]] } });
  const { deps: d, mailed } = deps();
  await runEventReminders(client, [church("o")], d);
  assertEquals(mailed.length, CLAIM_PAGE + 1);
  assertEquals(queries.filter((q) => q.rpc === "event_notice_claim").map((q) => q.args!._after), [null, page.at(-1)!.profile_id]);
});

// ── A reply-by date ─────────────────────────────────────────────────────────

Deno.test("an event months away is read once its reply-by date is near, and asks from its own list", async () => {
  const far = event("far", 60 * 24, { reply_by: event("x", 3).start_time });
  const { client, queries } = fakeClient({
    closing: { o: [far] },
    claims: { far: [[claim("ann", { message: "request", push_requests: false })]] },
  });
  const { deps: d, mailed } = deps();
  await runEventReminders(client, [church("o")], d);
  assertEquals(mailed.map((m) => [m.message, m.date.replyByIso]), [["request", far.reply_by]]);
  const call = queries.find((q) => q.rpc)!;
  assertEquals([call.args!._remind, call.args!._ask], [false, true]);
  assertEquals(settles(queries)[0].filters.includes("kind=request"), true);
});

// ── Push first ──────────────────────────────────────────────────────────────

for (const message of ["reminder", "request", "household"] as const) {
  const about = message === "household" ? SAM : [];
  const kind = message === "reminder" ? "reminders" : "requests";
  const other = message === "reminder" ? "requests" : "reminders";
  /** The other kind's switches say the opposite, so a wrong one shows. */
  const person = (push: boolean, email: boolean, rest: Partial<NoticeClaimRow> = {}) =>
    claim("ann", {
      message, about, [`push_${kind}`]: push, [`email_${kind}`]: email,
      ...(message === "reminder" ? { [`push_${other}`]: !push, [`email_${other}`]: !email } : {}), ...rest,
    });

  Deno.test(`${message}: a phone that takes the push means no email`, async () => {
    const run = await runOne([person(true, true)], { phones: { ann: "reached" } });
    assertEquals([run.pushed, run.mailed, run.settled], [["ann"], [], ["ann"]]);
    assertEquals(run.toggles, [message === "reminder" ? "event_reminders" : null]);
  });

  Deno.test(`${message}: Push off and Email on sends the email and no push`, async () => {
    const run = await runOne([person(false, true)], { phones: { ann: "reached" } });
    assertEquals([run.pushed, run.mailed.length, run.settled], [[], 1, ["ann"]]);
  });

  Deno.test(`${message}: with both off, or no phone and Email off, nothing goes and nothing is tried again`, async () => {
    for (const run of [await runOne([person(false, false)], { phones: { ann: "reached" } }), await runOne([person(true, false)])]) {
      assertEquals([run.mailed, run.settled, run.released], [[], ["ann"], []]);
    }
  });

  Deno.test(`${message}: a push that reached nobody is followed by the email`, async () => {
    for (const outcome of ["no_phone", "gone", "refused", "unknown"] as const) {
      const run = await runOne([person(true, true)], { phones: { ann: outcome } });
      assertEquals([run.mailed.length, run.settled, run.released], [1, ["ann"], []], outcome);
    }
  });

  Deno.test(`${message}: refused everywhere with Email off waits for the next firing, unknown never goes again`, async () => {
    const refused = await runOne([person(true, false)], { phones: { ann: "refused" } });
    assertEquals([refused.mailed, refused.released, refused.unpushed], [[], ["ann"], ["ann"]]);
    const unknown = await runOne([person(true, false)], { phones: { ann: "unknown" } });
    assertEquals([unknown.settled, unknown.released, unknown.unpushed], [["ann"], [], []]);
  });

  Deno.test(`${message}: someone an earlier firing may have pushed to gets only the email`, async () => {
    const run = await runOne([person(true, true, { was_pushed: true })], { phones: { ann: "reached" } });
    assertEquals([run.pushed, run.mailed.length], [[], 1]);
  });

  Deno.test(`${message}: a member with no email address still gets the push`, async () => {
    const run = await runOne([person(true, true, { email: null })], { phones: { ann: "reached" } });
    assertEquals([run.pushed, run.mailed, run.settled], [["ann"], [], ["ann"]]);
  });
}

Deno.test("the push is recorded before it goes out, and only a person whose record took it is pushed", async () => {
  const run = await runOne([claim("ann")], { phones: { ann: "reached" } });
  assertEquals(settles(run.queries)[0], {
    values: { pushed_at: NOW.toISOString() },
    filters: ["org_id=o", "event_id=e", "occurrence_date=2026-11-05", "kind=reminder", 'profile_id in ["ann"]', "pushed_at is null"],
  });
  const deleted = await runOne([claim("ann")], {}, { deletedEvents: ["e"] });
  assertEquals([deleted.pushed, deleted.mailed], [[], []]);
  const failed = await runOne([claim("ann")], {}, { failSettle: true });
  assertEquals([failed.pushed, failed.mailed], [[], []]);
});

Deno.test("phones that could not be read count as not reached", async () => {
  const run = await runOne([claim("ann"), claim("bob", { email_reminders: false })], { pushError: new Error("push_devices query failed") });
  assertEquals([run.mailed, run.settled, run.released], [["ann:reminder"], ["ann"], ["bob"]]);
  assertEquals(run.summary.failedItems, [{ org: "o", item: "e", error: "push failed: push_devices query failed" }]);
});

// ── A household ─────────────────────────────────────────────────────────────

Deno.test("a household name is added to the message the reader gets anyway", async () => {
  const people = [claim("ann", { about: SAM }), claim("bob", { message: "request", about: SAM })];
  const mail = await runOne(people);
  assertEquals(mail.mailed, ["ann:reminder>Sam", "bob:request>Sam"]);
  const push = await runOne(people, { phones: { ann: "reached", bob: "reached" } });
  assertEquals(push.bodies, [
    "Thursday, November 5 at 12:00 PM · Sam hasn't answered yet",
    "Are you going? Thursday, November 5 at 12:00 PM · Sam hasn't answered yet",
  ]);
});

Deno.test("a reader whose reminder switches are off hears about the household alone", async () => {
  const off = { about: SAM, push_reminders: false, email_reminders: false };
  const push = await runOne([claim("ann", off)], { phones: { ann: "reached" } });
  assertEquals([push.bodies, push.mailed], [["Sam hasn't answered yet. Thursday, November 5 at 12:00 PM"], []]);
  const mail = await runOne([claim("ann", { ...off, push_requests: false })]);
  assertEquals(mail.mailed, ["ann:household>Sam"]);
});

Deno.test("a reminder that can reach nobody gives way to the household message, never with a second push", async () => {
  const pushOnly = await runOne([claim("ann", { about: SAM, email_reminders: false })]);
  assertEquals([pushOnly.pushed, pushOnly.mailed, pushOnly.settled], [["ann"], ["ann:household>Sam"], ["ann"]]);
  // Email for Reminders is on but there is no address, so nothing was pushed yet.
  const noAddress = await runOne([claim("ann", { about: SAM, push_reminders: false, email: null })], { phones: { ann: "reached" } });
  assertEquals(noAddress.bodies, ["Sam hasn't answered yet. Thursday, November 5 at 12:00 PM"]);
});

Deno.test("a reminder whose email failed is tried again whole, not replaced", async () => {
  const run = await runOne([claim("ann", { about: SAM, push_reminders: false })], { outcomes: ["retry"] });
  assertEquals([run.mailed, run.released], [["ann:reminder>Sam"], ["ann"]]);
});

// ── Receipts ────────────────────────────────────────────────────────────────

Deno.test("a push its receipts say nobody got is followed by the email, once", async () => {
  const run = await runOne([claim("ann"), claim("bob")], { phones: { ann: "reached", bob: "reached" }, undelivered: { ann: "refused" } });
  assertEquals([run.mailed, run.reopened, run.summary.emailsSent], [["ann:reminder"], [], 1]);
});

Deno.test("with Email off, a refused push is opened again and one to a phone that is gone is not", async () => {
  const off = { email_reminders: false };
  const run = await runOne([claim("ann", off), claim("bob", off)], {
    phones: { ann: "reached", bob: "reached" }, undelivered: { ann: "refused", bob: "gone" },
  });
  assertEquals([run.mailed, run.reopened], [[], ["ann"]]);
});

Deno.test("an email that fails after its receipt opens the person again for the next firing", async () => {
  const run = await runOne([claim("ann")], { phones: { ann: "reached" }, undelivered: { ann: "gone" }, outcomes: ["retry"] });
  assertEquals([run.reopened, run.summary.emailsFailed], [["ann"], 1]);
});

Deno.test("a household name whose reminder push nobody got still goes by email", async () => {
  const run = await runOne([claim("ann", { about: SAM, email_reminders: false })], { phones: { ann: "reached" }, undelivered: { ann: "gone" } });
  assertEquals(run.mailed, ["ann:household>Sam"]);
});

// ── What a tap opens ────────────────────────────────────────────────────────

Deno.test("a notification opens a date edited on its own, or else the event on its date", () => {
  const notice = (replyEventId: string | null, occurrenceIso: string | null) =>
    eventPushNotice({
      message: "reminder",
      profileId: "ann",
      about: [],
      date: {
        groupId: "g1",
        recordEventId: "series",
        occurrenceDate: "2026-11-10",
        replyEventId,
        linkPath: "",
        startIso: "2026-11-11T01:00:00Z",
        title: "Bible study",
        location: "Fellowship hall",
        remind: true,
        ask: false,
        replyByIso: null,
        occurrenceIso,
      },
    }, "America/Chicago");

  assertEquals(notice(null, "2026-11-11T01:00:00.000Z"), {
    profileId: "ann",
    title: "Bible study",
    body: "Tuesday, November 10 at 7:00 PM · Fellowship hall",
    data: { kind: "event_reminder", groupId: "g1", eventId: "series", occurrence: "2026-11-11T01:00:00.000Z" },
  });
  assertEquals(notice("edited-date", null).data, { kind: "event_reminder", groupId: "g1", eventId: "edited-date" });
});

// ── A cancel while the run is under way ─────────────────────────────────────

const emailOnly = { push_reminders: false };

Deno.test("a date cancelled between the claim and the push reaches nobody, and releases everyone, never marked as pushed", async () => {
  const run = await runOne([], { phones: { ann: "reached", cy: "reached" } }, {
    events: { o: [event("e", 3), event("f", 4)] },
    claims: { e: [[claim("ann"), claim("ask", { message: "request" })]], f: [[claim("cy")]] },
    dateOn: { e: [false] },
  });
  assertEquals([run.pushed, run.mailed], [["cy"], []], "the next date still goes out");
  assertEquals([run.released, run.settled], [["ann", "ask"], ["cy"]]);
  // No mark was made, so none can outlive a clean-up that fails and pass for a push that went.
  assertEquals(settles(run.queries).filter((w) => w.values && "pushed_at" in w.values && w.filters.includes("event_id=e")), []);
  assertEquals([run.summary.emailsSent, run.summary.emailsFailed, run.summary.failedItems.length], [0, 0, 0]);
  assertEquals(run.queries.find((q) => q.rpc === "event_date_is_on")!.args, {
    _org_id: "o",
    _event_id: "e",
    _occurrence_date: "2026-11-05",
  });
});

Deno.test("a cancel after the reminders are pushed stops the requests to answer", async () => {
  const run = await runOne([claim("ann"), claim("ask", { message: "request" })], {
    phones: { ann: "reached", ask: "reached" },
  }, { dateOn: { e: [true, false] } });
  assertEquals([run.pushed, run.mailed, run.settled, run.released], [["ann"], [], ["ann"], ["ask"]]);
});

Deno.test("a cancel part way through the emails stops the rest, of either kind", async () => {
  const run = await runOne([
    claim("ann", emailOnly),
    claim("ask", { message: "request", push_requests: false }),
    claim("cy", emailOnly),
  ], {}, { dateOn: { e: [true, false] } });
  assertEquals([run.mailed, run.settled, run.released], [["ann:reminder"], ["ann"], ["ask", "cy"]]);
});

Deno.test("a cancel between a refused push and its email stops the email", async () => {
  const run = await runOne([claim("ann")], { phones: { ann: "refused" } }, { dateOn: { e: [true, false] } });
  assertEquals([run.pushed, run.mailed, run.settled, run.released], [["ann"], [], [], ["ann"]]);
});

Deno.test("a cancel before the receipts are read stops the email, and opens the person for after a restore", async () => {
  const run = await runOne([claim("ann")], { phones: { ann: "reached" }, undelivered: { ann: "gone" } }, {
    dateOn: { e: [true, false] },
  });
  assertEquals([run.mailed, run.reopened, run.unpushed], [[], ["ann"], ["ann"]]);
});

Deno.test("a date cancelled on its own is claimed, so its pass is used up, and a deleted one is not", async () => {
  const series = event("s", 24 * 200, { recurrence_frequency: "weekly", recurrence_end_mode: "never" });
  const start = event("x", 3).start_time;
  const date = { series_id: "s", series_occurrence_date: start, is_cancelled: true };
  const claimed = async (row: Partial<ReminderEventRow>) => {
    const run = await runOne([], {}, { events: { o: [event("x", 3, { ...date, ...row })] }, byId: { o: [series] }, claims: {} });
    return run.queries.filter((q) => q.rpc === "event_notice_claim").map((q) => [q.args!._event_id, q.args!._occurrence_date, q.args!._edited_id]);
  };
  const cancelled = { date_cancelled_at: NOW.toISOString() };
  assertEquals(await claimed({ ...cancelled, cancel_placeholder: true }), [["s", "2026-11-05", null]]);
  assertEquals(await claimed(cancelled), [["s", "2026-11-05", "x"]]);
  assertEquals(await claimed({}), []);
});

Deno.test("no more people are claimed once a date is found cancelled", async () => {
  const page = Array.from({ length: CLAIM_PAGE }, (_, i) => claim(`p${i}`, emailOnly));
  const run = await runOne(page, {}, { claims: { e: [page, [claim("late")]] }, dateOn: { e: [false] } });
  assertEquals(run.queries.filter((q) => q.rpc === "event_notice_claim").length, 1);
  assertEquals([run.mailed.length, run.released.length], [0, CLAIM_PAGE]);
});

for (const [what, people] of [
  ["a push", [claim("ann"), claim("bob")]],
  ["an email", [claim("ann", emailOnly), claim("bob", emailOnly)]],
] as const) {
  Deno.test(`a check that fails before ${what} sends nothing, releases everyone and is reported once`, async () => {
    const run = await runOne([...people], { phones: { ann: "reached", bob: "reached" } }, {
      dateOn: { e: [new Error("down")] },
    });
    assertEquals([run.pushed, run.mailed, run.settled, run.released], [[], [], [], ["ann", "bob"]]);
    assertEquals(run.summary.failedItems, [{ org: "o", item: "e", error: "event_date_is_on failed: down" }]);
  });
}
