// The moved-in notices against a recording fake: who is told what, the church
// every chain carries, and the marks that keep each notice to one email and
// one push.

import { assertEquals } from "jsr:@std/assert@1";
import { spotNoticeEmail } from "../_shared/email-html.ts";
import {
  runEventSpotNotices,
  spotEmailContent,
  type SpotNoticeRow,
  spotNoticePath,
  type SpotNoticesClient,
  spotPushNotice,
} from "../_shared/event-spot-notices.ts";
import type { ExpoPusher, PushNotice, PushResult, PushSwitch } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const START = new Date(NOW.getTime() + 3 * DAY).toISOString();

const church = (id: string): Org => ({ id, name: id, timezone: "America/Chicago", branding: null, org_email_domains: [] });

const row = (id: string, over: Partial<SpotNoticeRow> = {}): SpotNoticeRow => ({
  notice_id: id,
  event_id: "event",
  occurrence_date: "2026-11-10",
  edited_id: null,
  group_id: "group",
  title: "Potluck",
  starts_at: START,
  about_recipient: true,
  moved_first_name: "Dana",
  moved_preferred_name: null,
  recipient_id: `r-${id}`,
  email: `${id}@example.test`,
  first_name: "Dana",
  preferred_name: null,
  ...over,
});

interface Write {
  table: string;
  rows?: Array<Record<string, unknown>>;
  values?: Record<string, unknown>;
  filters: Array<[string, unknown]>;
}

/** Keeps each church's notices as the claim does: an attempted or claimed one is not handed out again. */
function fakeClient(
  notices: Record<string, SpotNoticeRow[]>,
  /** `beforeUpdate` is what another run does once the emails are queued. */
  opts: { failQueue?: boolean; beforeUpdate?: (attempted: Set<string>) => void } = {},
) {
  const writes: Write[] = [];
  const claimed = new Set<string>();
  const attempted = new Set<string>();
  const queued = new Map<string, Record<string, unknown>>();
  const client = {
    rpc(_fn: string, args: { _org_id: string }) {
      const data = (notices[args._org_id] ?? []).filter((n) => !claimed.has(n.notice_id) && !attempted.has(n.notice_id));
      data.forEach((n) => claimed.add(n.notice_id));
      return Promise.resolve({ data, error: null });
    },
    from(table: string) {
      const write: Write = { table, filters: [] };
      writes.push(write);
      const run = () => {
        const ids = (write.filters.find(([column]) => column === "id")?.[1] ?? []) as string[];
        if (write.values?.attempted_at === null) {
          ids.forEach((id) => (attempted.delete(id), claimed.delete(id)));
          return { data: [], error: null };
        }
        opts.beforeUpdate?.(attempted);
        const unattemptedOnly = write.filters.some(([column, value]) => column === "attempted_at" && value === null);
        const fresh = ids.filter((id) => !unattemptedOnly || !attempted.has(id));
        fresh.forEach((id) => attempted.add(id));
        return { data: fresh.map((id) => ({ id })), error: null };
      };
      const add = (column: string, value: unknown) => (write.filters.push([column, value]), chain);
      const chain = {
        eq: add,
        is: add,
        in: add,
        select: () => Promise.resolve(run()),
        then: (resolve: (v: unknown) => unknown) => resolve(run()),
      };
      return {
        update: (values: Record<string, unknown>) => ((write.values = values), chain),
        upsert: (rows: Array<Record<string, unknown>>) => {
          write.rows = rows;
          if (opts.failQueue) return Promise.resolve({ error: { message: "queue refused" } });
          for (const r of rows) if (!queued.has(r.idempotency_key as string)) queued.set(r.idempotency_key as string, r);
          return Promise.resolve({ error: null });
        },
      };
    },
  } as unknown as SpotNoticesClient;
  return { client, writes, queued, attempted, claimed };
}

function fakePusher(answer: (notices: PushNotice[]) => PushResult = (n) => ({ sent: n.length, failed: 0, unknown: 0 })) {
  const pushes: Array<{ orgId: string; toggle: PushSwitch | null; notices: PushNotice[] }> = [];
  const pusher: ExpoPusher = {
    totals: { sent: 0, failed: 0, unknown: 0, forgotten: 0 },
    push: (orgId, toggle, notices) => {
      pushes.push({ orgId, toggle, notices });
      return Promise.resolve(answer(notices));
    },
    pushEach: () => Promise.reject(new Error("not used here")),
    finish: () => Promise.resolve([]),
  };
  return { pusher, pushes };
}

const email = () => (n: SpotNoticeRow) => ({ to: n.email, subject: n.notice_id });

Deno.test("each church's notices are queued and pushed in that church, past every phone switch", async () => {
  const { client, writes, queued } = fakeClient({ a: [row("1"), row("2")], b: [row("3")] });
  const { pusher, pushes } = fakePusher();
  const run = await runEventSpotNotices(client, [church("a"), church("b")], { now: NOW, pusher, email });

  assertEquals([run.notices, run.emailsQueued, run.failed, run.failedItems], [3, 3, [], []]);
  assertEquals(pushes.map((p) => [p.orgId, p.toggle, p.notices.map((n) => n.profileId)]), [
    ["a", null, ["r-1", "r-2"]],
    ["b", null, ["r-3"]],
  ]);
  assertEquals([...queued.values()].map((r) => [r.org_id, r.profile_id, r.idempotency_key, r.expires_at]), [
    ["a", "r-1", "event-spot/1", START],
    ["a", "r-2", "event-spot/2", START],
    ["b", "r-3", "event-spot/3", START],
  ]);
  const orgs = writes.map((w) => w.rows ? w.rows[0].org_id : w.filters.find(([c]) => c === "org_id")?.[1]);
  assertEquals(orgs, ["a", "a", "b", "b"]);
});

Deno.test("a second firing sends no second copy", async () => {
  const { client, queued } = fakeClient({ a: [row("1")] });
  const first = fakePusher();
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher: first.pusher, email });
  const second = fakePusher();
  const rerun = await runEventSpotNotices(client, [church("a")], { now: NOW, pusher: second.pusher, email });
  assertEquals([rerun.notices, second.pushes.length, queued.size], [0, 0, 1]);
});

Deno.test("a notice another run marked first is not pushed again", async () => {
  const { client } = fakeClient({ a: [row("1"), row("2")] }, { beforeUpdate: (attempted) => attempted.add("1") });
  const { pusher, pushes } = fakePusher();
  const run = await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email });
  assertEquals([run.notices, pushes.map((p) => p.notices.map((n) => n.profileId))], [1, [["r-2"]]]);
});

Deno.test("someone with no address gets only the push", async () => {
  const { client, queued } = fakeClient({ a: [row("1", { email: null }), row("2", { email: " " })] });
  const { pusher, pushes } = fakePusher();
  const run = await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email });
  assertEquals([run.emailsQueued, queued.size, pushes[0].notices.length], [0, 0, 2]);
});

Deno.test("an email for a date months away expires with the queue, not the date", async () => {
  const far = new Date(NOW.getTime() + 200 * DAY).toISOString();
  const { client, queued } = fakeClient({ a: [row("1", { starts_at: far })] });
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher: fakePusher().pusher, email });
  assertEquals([...queued.values()][0].expires_at, new Date(NOW.getTime() + 35 * DAY).toISOString());
});

Deno.test("a push Expo refused outright is tried again, and its email is not doubled", async () => {
  const { client, queued } = fakeClient({ a: [row("1")] });
  const refused = fakePusher((n) => ({ sent: 0, failed: n.length, unknown: 0 }));
  const run = await runEventSpotNotices(client, [church("a")], { now: NOW, pusher: refused.pusher, email });
  assertEquals([run.notices, run.failedItems.length], [0, 1]);
  const { pusher, pushes } = fakePusher();
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email });
  assertEquals([pushes.length, queued.size], [1, 1]);
});

Deno.test("a push that may have arrived is never sent again", async () => {
  const { client } = fakeClient({ a: [row("1"), row("2")] });
  const unsure = fakePusher(() => ({ sent: 1, failed: 0, unknown: 1 }));
  const run = await runEventSpotNotices(client, [church("a")], { now: NOW, pusher: unsure.pusher, email });
  assertEquals(run.failedItems.length, 1);
  const { pusher, pushes } = fakePusher();
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email });
  assertEquals(pushes.length, 0);
});

Deno.test("a queue that refuses the emails pushes nothing and releases the claims", async () => {
  const { client, claimed, attempted } = fakeClient({ a: [row("1")] }, { failQueue: true });
  const { pusher, pushes } = fakePusher();
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email });
  assertEquals([pushes.length, claimed.size, attempted.size], [0, 0, 0]);
});

Deno.test("past the deadline nothing is sent and the claims are left for a later firing", async () => {
  const { client, queued, attempted } = fakeClient({ a: [row("1")] });
  const { pusher, pushes } = fakePusher();
  await runEventSpotNotices(client, [church("a")], { now: NOW, pusher, email, remainingMs: () => 0 });
  assertEquals([pushes.length, queued.size, attempted.size], [0, 0, 0]);
});

Deno.test("the push says who is off the waiting list", () => {
  const at = { starts_at: "2026-11-11T01:00:00+00:00" };
  const text = (over: Partial<SpotNoticeRow>) => {
    const { title, body } = spotPushNotice(row("1", { ...at, ...over }), "America/Chicago");
    return [title, body];
  };
  assertEquals(text({}), ["You're off the waiting list", "You're going to Potluck on Tuesday, November 10 at 7:00 PM."]);
  assertEquals(text({ about_recipient: false, moved_first_name: "Samuel", moved_preferred_name: "Sam" }), [
    "Sam is off the waiting list",
    "Sam is going to Potluck on Tuesday, November 10 at 7:00 PM.",
  ]);
  assertEquals(text({ about_recipient: false, moved_first_name: " ", moved_preferred_name: null }), [
    "Someone in your household is off the waiting list",
    "Someone in your household is going to Potluck on Tuesday, November 10 at 7:00 PM.",
  ]);
});

Deno.test("the email greets whoever gets it and says who is off the waiting list", () => {
  const at = { starts_at: "2026-11-11T01:00:00+00:00", first_name: "Ramon", preferred_name: "Ray" };
  const content = (over: Partial<SpotNoticeRow>) => spotEmailContent(row("1", { ...at, ...over }), "America/Chicago", "https://church.test");
  const subject = (over: Partial<SpotNoticeRow>) => spotNoticeEmail({ orgName: "Church", accent: "#000000", ...content(over) }).subject;
  assertEquals(content({}), {
    name: "Ray",
    moved: "recipient",
    title: "Potluck",
    dateLabel: "Tuesday, November 10 at 7:00 PM",
    eventUrl: "https://church.test/g/group/calendar/event?occurrence=2026-11-11T01%3A00%3A00.000Z",
  });
  assertEquals(subject({}), "You're off the waiting list: you're going to Potluck");

  const sam = { about_recipient: false, moved_first_name: "Samuel", moved_preferred_name: "Sam" };
  assertEquals([content(sam).name, content(sam).moved], ["Ray", { firstName: "Sam" }]);
  assertEquals(subject(sam), "Sam is off the waiting list: they're going to Potluck");

  const unnamed = { about_recipient: false, moved_first_name: " ", moved_preferred_name: null };
  assertEquals(content(unnamed).moved, { firstName: null });
  assertEquals(subject(unnamed), "Someone in your household is off the waiting list: they're going to Potluck");
});

Deno.test("the links open the exact date, a date edited on its own by its own page", () => {
  const at = { starts_at: "2026-11-11T01:00:00+00:00" };
  assertEquals(spotNoticePath(row("1", at)), "/g/group/calendar/event?occurrence=2026-11-11T01%3A00%3A00.000Z");
  const edited = row("1", { ...at, edited_id: "moved" });
  assertEquals(spotNoticePath(edited), "/g/group/calendar/moved");
  assertEquals(spotPushNotice(edited, "America/Chicago").data, { kind: "event_reminder", groupId: "group", eventId: "moved" });
});
