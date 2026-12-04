// The hourly run against a recording fake: what each firing costs a church
// in queries, and how the sent record, the time budget and Resend's answers
// decide what goes out.

import { assertEquals } from "jsr:@std/assert@1";
import { logged } from "./logged.ts";
import {
  type ClaimRow,
  type DueRow,
  type HourlyClient,
  type Recipient,
  runHourly,
  type SendOutcome,
} from "../_shared/serving-hourly.ts";
import type { Org } from "../_shared/orgs.ts";

const church = (id: string, timezone: string): Org => ({
  id,
  name: id,
  timezone,
  branding: null,
  org_email_domains: [],
});

// 14:00 UTC on Thursday, Nov 5: 9 AM in New York, 6 AM in Los Angeles, 4 AM in Honolulu.
const NOW = new Date("2026-11-05T14:00:00Z");

interface Recorded {
  table?: string;
  rpc?: string;
  filters: string[];
  values?: Record<string, unknown>;
  deleted?: boolean;
  args?: unknown;
}

interface FakeOptions {
  rows?: Record<string, DueRow[]>;
  claims?: Record<string, ClaimRow[]>;
  failSettings?: boolean;
  failSettle?: boolean;
  /** Per church, the people whose serving email switch is off. */
  switchedOff?: Record<string, string[]>;
  failSwitchRead?: boolean;
  failDelete?: boolean;
  /** How many more reminders the church's daily email cap allows; unlimited when absent. */
  capLeft?: number;
}

function fakeClient(options: FakeOptions = {}) {
  const queries: Recorded[] = [];
  let capLeft = options.capLeft ?? Infinity;

  function from(table: string) {
    const recorded: Recorded = { table, filters: [] };
    queries.push(recorded);
    const chain = {
      select: () => chain,
      update: (values: Record<string, unknown>) => {
        recorded.values = values;
        return chain;
      },
      delete: () => {
        recorded.deleted = true;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        recorded.filters.push(`${column}=${String(value)}`);
        return chain;
      },
      contains: (column: string, value: unknown) => {
        recorded.filters.push(`${column}@>${JSON.stringify(value)}`);
        return chain;
      },
      in: (column: string, values: readonly unknown[]) => {
        recorded.filters.push(`${column} in ${JSON.stringify(values)}`);
        return chain;
      },
      then(resolve: (v: unknown) => unknown) {
        if (table === "serving_team_settings") {
          if (options.failSettings) return resolve({ data: null, error: { message: "settings refused", code: "42501" } });
          const org = recorded.filters.find((f) => f.startsWith("org_id="))!.slice("org_id=".length);
          return resolve({ data: options.rows?.[org] ?? [], error: null });
        }
        if (table === "profiles") {
          if (options.failSwitchRead) return resolve({ data: null, error: { message: "profiles refused", code: "57014" } });
          const org = recorded.filters.find((f) => f.startsWith("org_id="))!.slice("org_id=".length);
          const asked = JSON.parse(recorded.filters.find((f) => f.startsWith("id in "))!.slice("id in ".length));
          const off = (options.switchedOff?.[org] ?? []).filter((id) => asked.includes(id));
          return resolve({ data: off.map((id) => ({ id })), error: null });
        }
        if (recorded.deleted) return resolve({ error: options.failDelete ? { message: "delete refused" } : null });
        return resolve({ error: options.failSettle ? { message: "settle refused" } : null });
      },
    };
    return chain;
  }

  const client = {
    from,
    rpc(fn: string, args: { _org_id: string }) {
      queries.push({ rpc: fn, args, filters: [] });
      if (fn === "email_quota_consume") return Promise.resolve({ data: capLeft-- > 0, error: null });
      return Promise.resolve({ data: options.claims?.[args._org_id] ?? [], error: null });
    },
  } as unknown as HourlyClient;

  return { client, queries };
}

type Passes = NonNullable<DueRow["teams"]>["serving_reminder_passes"];
type Block = Pick<DueRow, "schedule" | "window_weeks" | "date_from" | "date_to">;

const ROLLING: Block = { schedule: "rolling", window_weeks: 8, date_from: null, date_to: null };
const block = (date_from: string, date_to: string): Block => ({ schedule: "set", window_weeks: 8, date_from, date_to });

const team = (team_id: string, send_hour: number | null, passes: Passes = [], dates: Block = ROLLING): DueRow => ({
  team_id,
  reminder_days: [4],
  send_hour,
  ...dates,
  teams: { name: `Team ${team_id}`, group_id: "g1", serving_reminder_passes: passes },
});

const claim = (team_id: string, profile_id: string): ClaimRow => ({
  team_id,
  profile_id,
  email: `${profile_id}@example.test`,
  first_name: profile_id,
  preferred_name: null,
});

function deps(
  outcomes: SendOutcome[] | ((r: Recipient) => SendOutcome) = [],
  budget: { budgetMs: number; elapsed: () => number } = { budgetMs: 90_000, elapsed: () => 0 },
) {
  const sent: Recipient[] = [];
  const answers = Array.isArray(outcomes) ? [...outcomes] : null;
  return {
    sent,
    deps: {
      now: NOW,
      ...budget,
      sender: () => (recipient: Recipient) => {
        sent.push(recipient);
        return Promise.resolve(
          answers ? answers.shift() ?? ("sent" as const) : (outcomes as (r: Recipient) => SendOutcome)(recipient),
        );
      },
    },
  };
}

const queriesFor = (queries: Recorded[], orgId: string) =>
  queries.filter((q) =>
    q.filters.includes(`org_id=${orgId}`) || (q.args as { _org_id?: string } | undefined)?._org_id === orgId
  );

Deno.test("a church whose clock is outside the window costs no query", async () => {
  const { client, queries } = fakeClient({ rows: { honolulu: [team("t1", null)] } });
  const summary = await runHourly(client, [church("honolulu", "Pacific/Honolulu")], deps().deps);
  assertEquals(queries.length, 0);
  assertEquals(summary.due, 0);
  assertEquals(summary.emailsSent, 0);
});

Deno.test("a church with nothing due costs one query", async () => {
  // Los Angeles is at 6 AM: inside the window, but before every team's hour.
  const { client, queries } = fakeClient({ rows: { la: [team("t1", null), team("t2", 7)] } });
  const summary = await runHourly(client, [church("la", "America/Los_Angeles")], deps().deps);
  assertEquals(queries.length, 1);
  assertEquals(queries[0].table, "serving_team_settings");
  assertEquals(queries[0].filters, [
    "org_id=la",
    "enabled=true",
    'reminder_days@>[4]',
    "teams.serving_reminder_passes.send_date=2026-11-05",
  ]);
  assertEquals(summary.due, 0);
});

Deno.test("a set block that has ended, or not begun, costs the one read and no claim", async () => {
  const { client, queries } = fakeClient({
    rows: {
      ny: [
        team("ended", 9, [], block("2026-09-06", "2026-11-01")),
        team("ahead", 9, [], block("2026-11-15", "2027-05-02")),
        team("endsSunday", 9, [], block("2026-09-06", "2026-11-08")),
      ],
    },
    claims: { ny: [claim("endsSunday", "ann")] },
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(summary.due, 1);
  assertEquals(queries.find((q) => q.rpc === "serving_reminder_claim")?.args, {
    _org_id: "ny",
    _send_date: "2026-11-05",
    _service_date: "2026-11-08",
    _team_ids: ["endsSunday"],
  });
  assertEquals(sent.map((r) => r.teamId), ["endsSunday"]);
});

Deno.test("a set block with nothing due costs one query and no log-worthy work", async () => {
  const { client, queries } = fakeClient({ rows: { ny: [team("ended", 9, [], block("2026-09-06", "2026-11-01"))] } });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(queries.length, 1);
  assertEquals(summary.due, 0);
});

Deno.test("a team whose pass finished today costs no further work", async () => {
  const finished = [{ send_date: "2026-11-05", serving_reminder_sends: [{ sent_at: "2026-11-05T13:00:00Z" }] }];
  const { client, queries } = fakeClient({ rows: { ny: [team("t1", 9, finished)] } });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(queries.length, 1);
  assertEquals(summary.due, 0);
});

Deno.test("a pass with nothing to send counts as finished, so a later sign-up gets no reminder", async () => {
  const openAtPass = [{ send_date: "2026-11-05", serving_reminder_sends: [] }];
  const { client, queries } = fakeClient({ rows: { ny: [team("t1", 9, openAtPass)] } });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(queries.length, 1);
  assertEquals(summary.due, 0);
});

Deno.test("a due team is claimed once per church, mailed, and settled per team", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9), team("t3", 18)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob"), claim("t2", "cat")] },
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);

  assertEquals(summary.due, 2);
  assertEquals(summary.emailsSent, 3);
  assertEquals(sent.map((r) => [r.teamId, r.email, r.sendDate, r.serviceDate]), [
    ["t1", "ann@example.test", "2026-11-05", "2026-11-08"],
    ["t1", "bob@example.test", "2026-11-05", "2026-11-08"],
    ["t2", "cat@example.test", "2026-11-05", "2026-11-08"],
  ]);

  const [settings, rpc, switches, ...rest] = queries;
  const quota = rest.filter((q) => q.rpc === "email_quota_consume");
  const [settleT1, settleT2] = rest.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settings.table, "serving_team_settings");
  assertEquals(rpc.rpc, "serving_reminder_claim");
  assertEquals(rpc.args, {
    _org_id: "ny",
    _send_date: "2026-11-05",
    _service_date: "2026-11-08",
    _team_ids: ["t1", "t2"],
  });
  // The cap is reserved one reminder at a time, each just before its send.
  assertEquals(quota.map((q) => q.args), Array(3).fill({ _org_id: "ny", _n: 1 }));
  // One read of the Settings switch for everyone the claim returned.
  assertEquals(switches.table, "profiles");
  assertEquals(switches.filters, ["org_id=ny", 'id in ["ann","bob","cat"]', "email_announcements=false"]);
  assertEquals(queries.length, 8);
  assertEquals(settleT1.table, "serving_reminder_sends");
  assertEquals(settleT1.values, { sent_at: NOW.toISOString() });
  assertEquals(settleT1.filters, ["org_id=ny", "team_id=t1", "send_date=2026-11-05", 'profile_id in ["ann","bob"]']);
  assertEquals(settleT2.filters, ["org_id=ny", "team_id=t2", "send_date=2026-11-05", 'profile_id in ["cat"]']);
});

Deno.test("a pass left unfinished by an earlier firing is picked up", async () => {
  const unfinished = [{ send_date: "2026-11-05", serving_reminder_sends: [{ sent_at: "2026-11-05T13:00:00Z" }, { sent_at: null }] }];
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9, unfinished)] },
    claims: { ny: [claim("t1", "bob")] },
  });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(summary.due, 1);
  assertEquals(summary.emailsSent, 1);
  assertEquals(queries.map((q) => q.table ?? q.rpc), [
    "serving_team_settings",
    "serving_reminder_claim",
    "profiles",
    "email_quota_consume",
    "serving_reminder_sends",
  ]);
  assertEquals(queries[3].args, { _org_id: "ny", _n: 1 });
});

Deno.test("a church at its daily email cap releases every claim, mails nothing, and is not a failure", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t2", "bob")] },
    capLeft: 0,
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent, []);
  assertEquals(summary.capped, 2);
  assertEquals(summary.emailsSent, 0);
  assertEquals(summary.emailsFailed, 0);
  assertEquals(summary.failed, []);
  assertEquals(summary.failedItems, []);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ claimed_at: null }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob"]'],
  ]);
  // Asked once: the reminders behind the refused one are released unasked.
  assertEquals(queries.filter((q) => q.rpc === "email_quota_consume").length, 1);
});

Deno.test("a cap reached partway mails what it allowed and releases the rest", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob"), claim("t1", "cat")] },
    capLeft: 1,
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent.map((r) => r.email), ["ann@example.test"]);
  assertEquals(summary.emailsSent, 1);
  assertEquals(summary.capped, 2);
  assertEquals(summary.failedItems, []);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob","cat"]'],
  ]);
});

Deno.test("a church with nothing claimed reserves nothing against its cap", async () => {
  const { client, queries } = fakeClient({ rows: { ny: [team("t1", 9)] }, claims: { ny: [] } });
  await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(queries.map((q) => q.table ?? q.rpc), ["serving_team_settings", "serving_reminder_claim"]);
});

Deno.test("a sender that throws fails that one reminder, and the rest of the church still goes out and settles", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob"), claim("t2", "cat")] },
  });
  const { deps: d, sent } = deps((r) => {
    if (r.email === "ann@example.test") throw new Error("group_settings query failed");
    return "sent";
  });
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent.length, 3);
  assertEquals(summary.emailsSent, 2);
  assertEquals(summary.emailsFailed, 1);
  assertEquals(summary.failed, []);
  assertEquals(summary.failedItems.map((f) => f.item), ["t1"]);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["bob"]'],
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["cat"]'],
    [{ claimed_at: null }, 'profile_id in ["ann"]'],
  ]);
});

Deno.test("a send Resend refuses releases its claim and counts as a failed email", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob")] },
  });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps(["sent", "retry"]).deps);
  assertEquals(summary.emailsSent, 1);
  assertEquals(summary.emailsFailed, 1);
  assertEquals(summary.failedItems, []);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob"]'],
  ]);
});

Deno.test("a rate limit releases every remaining claim and stops the firing", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9)], chicago: [team("t3", 8)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob"), claim("t2", "cat")], chicago: [claim("t3", "dan")] },
  });
  const { deps: d, sent } = deps(["sent", "rate_limited"]);
  const summary = await runHourly(
    client,
    [church("ny", "America/New_York"), church("chicago", "America/Chicago")],
    d,
  );
  assertEquals(summary.rateLimited, true);
  assertEquals(summary.emailsSent, 1);
  assertEquals(summary.emailsFailed, 0);
  assertEquals(sent.length, 2);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob"]'],
    [{ claimed_at: null }, 'profile_id in ["cat"]'],
  ]);
  // Only the two reminders that were tried are counted against the cap.
  assertEquals(queries.filter((q) => q.rpc === "email_quota_consume").length, 2);
  // The second church is never read.
  assertEquals(queriesFor(queries, "chicago").length, 0);
});

Deno.test("a firing out of budget stops starting teams, releases what it claimed, and is not a failure", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9)], chicago: [team("t2", 8)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob")], chicago: [claim("t2", "cat")] },
  });
  let calls = 0;
  const { deps: d, sent } = deps(["sent"], { budgetMs: 1000, elapsed: () => (calls++ > 1 ? 1000 : 0) });
  const summary = await runHourly(
    client,
    [church("ny", "America/New_York"), church("chicago", "America/Chicago")],
    d,
  );
  assertEquals(summary.budgetExhausted, true);
  assertEquals(summary.failed, []);
  assertEquals(summary.failedItems, []);
  assertEquals(summary.emailsSent, 1);
  assertEquals(sent.map((r) => r.email), ["ann@example.test"]);
  const settles = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(settles.map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ claimed_at: null }, 'profile_id in ["bob"]'],
  ]);
  assertEquals(queries.filter((q) => q.rpc === "email_quota_consume").length, 1);
  assertEquals(queriesFor(queries, "chicago").length, 0);
});

Deno.test("a settings read that fails is that church's failure and the others still run", async () => {
  const { client } = fakeClient({ failSettings: true });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(summary.failed.map((f) => f.org), ["ny"]);
});

Deno.test("a settings read that fails logs the database's code before it becomes the church's failure text", async () => {
  const { client } = fakeClient({ failSettings: true });
  const lines = await logged(() => runHourly(client, [church("ny", "America/New_York")], deps().deps));
  assertEquals(
    lines.filter((line) => line.code === "42501").map((line) => line.what),
    ["serving_team_settings query failed"],
  );
});

Deno.test("a zone Intl rejects fails that church before any query", async () => {
  const { client, queries } = fakeClient({ rows: { bad: [team("t1", 9)] } });
  const summary = await runHourly(client, [church("bad", "Nowhere/Bogus")], deps().deps);
  assertEquals(queries.length, 0);
  assertEquals(summary.failed.length, 1);
});

Deno.test("a settle that fails is recorded against the team after the mail went out", async () => {
  const { client } = fakeClient({ rows: { ny: [team("t1", 9)] }, claims: { ny: [claim("t1", "ann")] }, failSettle: true });
  const summary = await runHourly(client, [church("ny", "America/New_York")], deps().deps);
  assertEquals(summary.emailsSent, 1);
  assertEquals(summary.failedItems.map((f) => f.item), ["t1"]);
});

Deno.test("a person with the serving email switch off is not mailed, and their reminder leaves the record", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob"), claim("t2", "cat")] },
    switchedOff: { ny: ["bob"] },
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent.map((r) => r.email), ["ann@example.test", "cat@example.test"]);
  assertEquals(summary.emailsSent, 2);
  assertEquals(summary.emailsFailed, 0);
  assertEquals(summary.failedItems, []);
  const sends = queries.filter((q) => q.table === "serving_reminder_sends");
  assertEquals(sends.filter((q) => q.deleted).map((q) => q.filters), [
    ["org_id=ny", "team_id=t1", "send_date=2026-11-05", 'profile_id in ["bob"]'],
  ]);
  assertEquals(sends.filter((q) => !q.deleted).map((q) => [q.values, q.filters.at(-1)]), [
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["ann"]'],
    [{ sent_at: NOW.toISOString() }, 'profile_id in ["cat"]'],
  ]);
  // No place against the daily cap is reserved for a dropped reminder.
  assertEquals(queries.filter((q) => q.rpc === "email_quota_consume").length, 2);
});

Deno.test("a team whose every reminder is switched off mails nobody and settles nothing", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9)] },
    claims: { ny: [claim("t1", "ann")] },
    switchedOff: { ny: ["ann"] },
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent, []);
  assertEquals(summary.failed, []);
  assertEquals(queries.map((q) => q.table ?? q.rpc), [
    "serving_team_settings",
    "serving_reminder_claim",
    "profiles",
    "serving_reminder_sends",
  ]);
  assertEquals(queries[3].deleted, true);
});

Deno.test("a switch read that fails mails nobody, releases every claim, and is that church's failure", async () => {
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9), team("t2", 9)], chicago: [team("t3", 8)] },
    claims: { ny: [claim("t1", "ann"), claim("t2", "bob")], chicago: [claim("t3", "dan")] },
    failSwitchRead: true,
  });
  const { deps: d, sent } = deps();
  let summary: Awaited<ReturnType<typeof runHourly>> | undefined;
  const lines = await logged(async () => {
    summary = await runHourly(
      client,
      [church("ny", "America/New_York"), church("chicago", "America/Chicago")],
      d,
    );
  });
  assertEquals(summary?.failed.map((f) => f.org), ["ny", "chicago"]);
  assertEquals(summary?.emailsSent, 0);
  assertEquals(sent, []);
  assertEquals(queries.filter((q) => q.rpc === "email_quota_consume").length, 0);
  const sends = queriesFor(queries, "ny").filter((q) => q.table === "serving_reminder_sends");
  assertEquals(sends.map((q) => [q.deleted ?? false, q.values, q.filters.at(-1)]), [
    [false, { claimed_at: null }, 'profile_id in ["ann"]'],
    [false, { claimed_at: null }, 'profile_id in ["bob"]'],
  ]);
  assertEquals(
    lines.filter((line) => line.code === "57014").map((line) => line.what),
    ["serving reminder switch read failed", "serving reminder switch read failed"],
  );
});

Deno.test("a dropped reminder whose delete fails is recorded against the team, and the rest still go out", async () => {
  const { client } = fakeClient({
    rows: { ny: [team("t1", 9)] },
    claims: { ny: [claim("t1", "ann"), claim("t1", "bob")] },
    switchedOff: { ny: ["bob"] },
    failDelete: true,
  });
  const { deps: d, sent } = deps();
  const summary = await runHourly(client, [church("ny", "America/New_York")], d);
  assertEquals(sent.map((r) => r.email), ["ann@example.test"]);
  assertEquals(summary.emailsSent, 1);
  assertEquals(summary.failedItems.map((f) => f.item), ["t1"]);
});

Deno.test("the switch read and the delete stay inside the church being processed", async () => {
  // The same person id is switched off in Chicago only; New York's reminder still goes.
  const { client, queries } = fakeClient({
    rows: { ny: [team("t1", 9)], chicago: [team("t2", 8)] },
    claims: { ny: [claim("t1", "ann")], chicago: [claim("t2", "ann"), claim("t2", "dan")] },
    switchedOff: { chicago: ["ann"] },
  });
  const { deps: d, sent } = deps();
  await runHourly(client, [church("ny", "America/New_York"), church("chicago", "America/Chicago")], d);
  assertEquals(sent.map((r) => [r.orgId, r.email]), [
    ["ny", "ann@example.test"],
    ["chicago", "dan@example.test"],
  ]);
  const added = queries.filter((q) => q.table === "profiles" || q.deleted);
  assertEquals(added.map((q) => [q.table, q.filters[0]]), [
    ["profiles", "org_id=ny"],
    ["profiles", "org_id=chicago"],
    ["serving_reminder_sends", "org_id=chicago"],
  ]);
});
