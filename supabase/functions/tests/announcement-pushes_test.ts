// The announcement push run against a recording fake: the church every
// chain carries, the claim that keeps each announcement to one push, and who
// in the group it goes to.

import { assertEquals } from "jsr:@std/assert@1";
import {
  type AnnouncementEmailBuilder,
  type AnnouncementPushesClient,
  type AnnouncementRow,
  EMAIL_EXPIRY_MS,
  LOOKBACK_MS,
  runAnnouncementPushes,
  STALE_CLAIM_MS,
} from "../_shared/announcement-pushes.ts";
import type { ExpoPusher, PushNotice, PushResult, PushSwitch } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";

const church = (id: string): Org => ({ id, name: id, timezone: "America/Chicago", branding: null, org_email_domains: [] });

const NOW = new Date("2026-12-02T15:05:00Z");

const announcement = (id: string, group: string, author: string | null = null): AnnouncementRow => ({
  id,
  group_id: group,
  title: `Title ${id}`,
  author_id: author,
  content: "[]",
  groups: { name: `Group ${group}` },
});

interface Recorded {
  table: string;
  op: string;
  filters: string[];
  rows?: Array<Record<string, unknown>>;
  values?: Record<string, unknown>;
}

interface FakeOptions {
  /** Per org, the announcements the window read returns. */
  announcements?: Record<string, AnnouncementRow[]>;
  /** Per group, its members' profile ids. */
  members?: Record<string, string[]>;
  pending?: string[];
  failMembersOf?: string;
  /** Claims an earlier firing left stale and never attempted. */
  staleClaims?: string[];
  /** Claims an earlier firing attempted. */
  attemptedClaims?: string[];
  /** Per person, their address; a person missing here has none. */
  emails?: Record<string, string>;
  /** People with Email for Announcements off. */
  emailOff?: string[];
  /** Members without an account. */
  noLogin?: string[];
  failQueue?: boolean;
}

function fakeClient(options: FakeOptions = {}) {
  const queries: Recorded[] = [];
  const claimed = new Set<string>([...(options.staleClaims ?? []), ...(options.attemptedClaims ?? [])]);
  const stale = new Set<string>(options.staleClaims ?? []);
  const attempted = new Set<string>(options.attemptedClaims ?? []);

  function from(table: string) {
    const recorded: Recorded = { table, op: "select", filters: [] };
    queries.push(recorded);
    const values = new Map<string, unknown>();
    let limit: number | null = null;
    let after: string | null = null;
    const filter = (text: string, column: string, value: unknown) => {
      recorded.filters.push(text);
      values.set(column, value);
      return chain;
    };
    const chain = {
      select: () => chain,
      upsert: (rows: Array<Record<string, unknown>>) => {
        recorded.op = "upsert";
        recorded.rows = rows;
        return chain;
      },
      delete: () => {
        recorded.op = "delete";
        return chain;
      },
      update: (update: Record<string, unknown>) => {
        recorded.op = "update";
        recorded.values = update;
        return chain;
      },
      is: (column: string, value: null) => filter(`${column} is ${String(value)}`, column, value),
      lt: (column: string, value: string) => filter(`${column}<${value}`, column, value),
      eq: (column: string, value: unknown) => filter(`${column}=${String(value)}`, column, value),
      neq: (column: string, value: unknown) => filter(`${column}!=${String(value)}`, column, value),
      gte: (column: string, value: string) => filter(`${column}>=${value}`, column, value),
      lte: (column: string, value: string) => filter(`${column}<=${value}`, column, value),
      in: (column: string, list: readonly string[]) => filter(`${column} in ${JSON.stringify(list)}`, column, list),
      order: () => chain,
      limit: (count: number) => {
        limit = count;
        return chain;
      },
      gt: (column: string, value: string) => {
        recorded.filters.push(`${column}>${value}`);
        after = value;
        return chain;
      },
      then(resolve: (v: unknown) => unknown) {
        const org = values.get("org_id") as string;
        if (table === "announcements") {
          const all = (options.announcements?.[org] ?? [])
            .filter((a) => after === null || a.id > after)
            .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
          return resolve({ data: limit === null ? all : all.slice(0, limit), error: null });
        }
        if (table === "announcement_push_sends" && recorded.op === "upsert") {
          const fresh = recorded.rows!.map((r) => r.announcement_id as string).filter((id) => !claimed.has(id));
          fresh.forEach((id) => claimed.add(id));
          return resolve({ data: fresh.map((announcement_id) => ({ announcement_id })), error: null });
        }
        if (table === "announcement_push_sends" && recorded.op === "delete") {
          claimed.delete(values.get("announcement_id") as string);
          attempted.delete(values.get("announcement_id") as string);
          return resolve({ error: null });
        }
        if (table === "announcement_push_sends" && recorded.op === "update" && "claimed_at" in recorded.values!) {
          const taken = (values.get("announcement_id") as string[]).filter((id) => stale.has(id) && !attempted.has(id));
          taken.forEach((id) => stale.delete(id));
          return resolve({ data: taken.map((announcement_id) => ({ announcement_id })), error: null });
        }
        if (table === "announcement_push_sends" && recorded.op === "update") {
          const id = values.get("announcement_id") as string;
          if (!claimed.has(id) || attempted.has(id)) return resolve({ data: [], error: null });
          attempted.add(id);
          return resolve({ data: [{ announcement_id: id }], error: null });
        }
        if (table === "group_members") {
          const group = values.get("group_id") as string;
          if (group === options.failMembersOf) return resolve({ data: null, error: { message: "members refused" } });
          const all = (options.members?.[group] ?? [])
            .filter((profile_id) => after === null || profile_id > after)
            .sort()
            .map((profile_id) => ({ profile_id }));
          return resolve({ data: limit === null ? all : all.slice(0, limit), error: null });
        }
        if (table === "queued_emails") {
          if (options.failQueue) return resolve({ error: { message: "queue refused" } });
          return resolve({ error: null });
        }
        const ids = values.get("id") as string[];
        if (recorded.filters.includes("email_group_announcements=true")) {
          return resolve({
            data: ids
              .filter((id) => !options.emailOff?.includes(id))
              .filter((id) => !(recorded.filters.includes("has_login=true") && options.noLogin?.includes(id)))
              .map((id) => ({ id, email: options.emails?.[id] ?? null, first_name: `First ${id}`, preferred_name: null })),
            error: null,
          });
        }
        const excludesPending = recorded.filters.includes("role!=pending");
        return resolve({
          data: ids.filter((id) => !(excludesPending && options.pending?.includes(id))).map((id) => ({ id })),
          error: null,
        });
      },
    };
    return chain;
  }

  return { client: { from } as unknown as AnnouncementPushesClient, queries, claimed, attempted };
}

function fakePusher(answer: (notices: PushNotice[]) => PushResult = (notices) => ({ sent: notices.length, failed: 0, unknown: 0 })) {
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

Deno.test("every chain carries the church being run, and only the last day's published announcements are read", async () => {
  const { client, queries } = fakeClient({
    announcements: { "org-a": [announcement("a1", "ga"), announcement("a2", "ga")], "org-b": [announcement("b1", "gb")] },
    members: { ga: ["ann"], gb: ["bob"] },
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementPushes(client, [church("org-a"), church("org-b")], { now: NOW, pusher });

  assertEquals(run.announcements, 3);
  assertEquals(
    pushes.map((p) => [p.orgId, p.notices.map((n) => n.profileId)]),
    [["org-a", ["ann"]], ["org-a", ["ann"]], ["org-b", ["bob"]]],
  );
  const orgOf = (q: Recorded) => {
    if (q.rows) {
      const orgs = [...new Set(q.rows.map((row) => row.org_id))];
      return orgs.length === 1 ? orgs[0] : `mixed: ${orgs.join(",")}`;
    }
    return q.filters.find((f) => f.startsWith("org_id="))?.slice("org_id=".length);
  };
  assertEquals(queries.map(orgOf), [...Array(9).fill("org-a"), ...Array(6).fill("org-b")]);
  assertEquals(queries[0].filters, [
    "org_id=org-a",
    "is_published=true",
    `published_at<=${NOW.toISOString()}`,
    `published_at>=${new Date(NOW.getTime() - LOOKBACK_MS).toISOString()}`,
  ]);
});

Deno.test("an announcement goes to its group's members with Announcements on, but not its author or a pending person", async () => {
  const { client } = fakeClient({
    announcements: { o: [announcement("a1", "g1", "leader")] },
    members: { g1: ["leader", "ann", "pat"] },
    pending: ["pat"],
  });
  const { pusher, pushes } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(pushes.length, 1);
  assertEquals(pushes[0].toggle, "announcements");
  assertEquals(pushes[0].notices, [{
    profileId: "ann",
    title: "Title a1",
    body: "New announcement in Group g1",
    data: { kind: "announcement", groupId: "g1", announcementId: "a1" },
  }]);
});

Deno.test("a second firing pushes nothing new", async () => {
  const { client, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann"] },
  });
  const first = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher: first.pusher });
  const second = fakePusher();
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher: second.pusher });

  assertEquals(first.pushes.length, 1);
  assertEquals(second.pushes.length, 0);
  assertEquals(run.announcements, 0);
  assertEquals([...claimed], ["a1"]);
});

Deno.test("an announcement that fails is released for the next firing and the others still go", async () => {
  const { client, queries, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1"), announcement("a2", "g2")] },
    members: { g2: ["bob"] },
    failMembersOf: "g1",
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.failedItems, [{ org: "o", item: "a1", error: "group_members query failed: members refused" }]);
  assertEquals(pushes.map((p) => p.notices[0].data), [{ kind: "announcement", groupId: "g2", announcementId: "a2" }]);
  assertEquals([...claimed], ["a2"]);
  assertEquals(
    queries.filter((q) => q.op === "delete").map((q) => q.filters),
    [["org_id=o", "announcement_id=a1"]],
  );
});

Deno.test("a church with no recent announcement claims nothing", async () => {
  const { client, queries } = fakeClient();
  const { pusher, pushes } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(queries.map((q) => q.table), ["announcements"]);
  assertEquals(pushes.length, 0);
});

Deno.test("an announcement Expo accepted none of is released for the next firing", async () => {
  const { client, queries, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann", "bob"] },
  });
  const { pusher } = fakePusher((notices) => ({ sent: 0, failed: notices.length, unknown: 0 }));
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.announcements, 0);
  assertEquals(run.failedItems, [{ org: "o", item: "a1", error: "Expo accepted none of 2 push(es)" }]);
  assertEquals([...claimed], []);
  assertEquals(
    queries.filter((q) => q.op === "delete").map((q) => q.filters),
    [["org_id=o", "announcement_id=a1"]],
  );
});

Deno.test("an announcement some phones got keeps its claim and records the pushes that failed", async () => {
  const { client, queries, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann", "bob"] },
  });
  const { pusher } = fakePusher(() => ({ sent: 1, failed: 1, unknown: 0 }));
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.announcements, 1);
  assertEquals(run.failedItems, [{ org: "o", item: "a1", error: "1 push(es) failed, 0 unconfirmed" }]);
  assertEquals([...claimed], ["a1"]);
  assertEquals(queries.filter((q) => q.op === "delete").length, 0);
});

Deno.test("an announcement whose send got no answer keeps its claim", async () => {
  const { client, queries, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann", "bob"] },
  });
  const { pusher } = fakePusher((notices) => ({ sent: 0, failed: 0, unknown: notices.length }));
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.failedItems, [{ org: "o", item: "a1", error: "0 push(es) failed, 2 unconfirmed" }]);
  assertEquals([...claimed], ["a1"]);
  assertEquals(queries.filter((q) => q.op === "delete").length, 0);
});

Deno.test("a group larger than one PostgREST page is read to the end", async () => {
  const everyone = Array.from({ length: 2500 }, (_, i) => `p${String(i).padStart(4, "0")}`);
  const { client, queries } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: everyone },
  });
  const { pusher, pushes } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(queries.filter((q) => q.table === "group_members").length, 3);
  assertEquals(pushes[0].notices.map((n) => n.profileId), everyone);
});

Deno.test("more announcements than one PostgREST page are read by id, each claimed and pushed once", async () => {
  const all = Array.from({ length: 1500 }, (_, i) => announcement(`a${String(i).padStart(4, "0")}`, "g1"));
  const { client, queries } = fakeClient({ announcements: { o: all }, members: { g1: ["ann"] } });
  const { pusher, pushes } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  const reads = queries.filter((q) => q.table === "announcements");
  assertEquals(reads.length, 2);
  assertEquals(reads[1].filters.at(-1), "id>a0999");
  assertEquals(pushes.length, 1500);
});

Deno.test("a stale claim no firing attempted is taken over and pushed, and an attempted one never is", async () => {
  const { client, queries } = fakeClient({
    announcements: { o: [announcement("a1", "g1"), announcement("a2", "g1")] },
    members: { g1: ["ann"] },
    staleClaims: ["a1"],
    attemptedClaims: ["a2"],
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.announcements, 1);
  assertEquals(pushes.map((p) => p.notices[0].data), [{ kind: "announcement", groupId: "g1", announcementId: "a1" }]);
  const takeOver = queries.find((q) => q.op === "update" && q.values && "claimed_at" in q.values)!;
  assertEquals(takeOver.filters, [
    "org_id=o",
    "attempted_at is null",
    `claimed_at<${new Date(NOW.getTime() - STALE_CLAIM_MS).toISOString()}`,
    'announcement_id in ["a1","a2"]',
  ]);
});

Deno.test("each claim is marked attempted before its push, so a later firing cannot take it over", async () => {
  const { client, attempted } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann"] },
  });
  let attemptedAtPush = false;
  const { pusher } = fakePusher((notices) => {
    attemptedAtPush = attempted.has("a1");
    return { sent: notices.length, failed: 0, unknown: 0 };
  });
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(attemptedAtPush, true);
});

Deno.test("out of time, the announcements not yet attempted keep their claim for a later firing", async () => {
  const { client, claimed, attempted } = fakeClient({
    announcements: { o: [announcement("a1", "g1"), announcement("a2", "g1")] },
    members: { g1: ["ann"] },
  });
  const { pusher, pushes } = fakePusher();
  let left = 1;
  const run = await runAnnouncementPushes(client, [church("o")], {
    now: NOW,
    pusher: { ...pusher, push: (...args) => { left = 0; return pusher.push(...args); } },
    remainingMs: () => left,
  });

  assertEquals(run.announcements, 1);
  assertEquals(pushes.length, 1);
  assertEquals([...claimed].sort(), ["a1", "a2"]);
  assertEquals([...attempted], ["a1"]);
});

const buildEmail: AnnouncementEmailBuilder = (a, r) => ({ to: r.email, subject: a.title, name: r.firstName });

Deno.test("an announcement's email is queued once per member with an address and the switch on", async () => {
  const { client, queries } = fakeClient({
    announcements: { o: [announcement("a1", "g1", "leader")] },
    members: { g1: ["leader", "ann", "bob", "cal", "pat"] },
    pending: ["pat"],
    emails: { leader: "l@example.test", ann: "ann@example.test", cal: "cal@example.test", pat: "pat@example.test" },
    emailOff: ["cal"],
  });
  const { pusher } = fakePusher();
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher, email: () => buildEmail });

  assertEquals(run.emailsQueued, 1);
  const insert = queries.find((q) => q.table === "queued_emails")!;
  assertEquals(insert.op, "upsert");
  assertEquals(insert.rows, [{
    org_id: "o",
    profile_id: "ann",
    announcement_id: "a1",
    payload: { to: "ann@example.test", subject: "Title a1", name: "First ann" },
    idempotency_key: "announcement/a1/ann",
    expires_at: new Date(NOW.getTime() + EMAIL_EXPIRY_MS).toISOString(),
  }]);
  const read = queries.find((q) => q.filters.includes("email_group_announcements=true"))!;
  assertEquals(read.filters[0], "org_id=o");
});

Deno.test("a member without an account is not emailed", async () => {
  const { client, queries } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann", "bo"] },
    emails: { ann: "ann@example.test", bo: "bo@example.test" },
    noLogin: ["bo"],
  });
  const { pusher } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher, email: () => buildEmail });
  assertEquals(
    queries.filter((q) => q.table === "queued_emails").flatMap((q) => q.rows!.map((r) => r.profile_id)),
    ["ann"],
  );
});

Deno.test("emails are queued before the claim is marked attempted", async () => {
  const { client, queries } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann"] },
    emails: { ann: "ann@example.test" },
  });
  const { pusher } = fakePusher();
  await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher, email: () => buildEmail });

  const queued = queries.findIndex((q) => q.table === "queued_emails");
  const attempt = queries.findIndex((q) => q.op === "update" && q.values && "attempted_at" in q.values);
  assertEquals(queued >= 0 && queued < attempt, true);
});

Deno.test("an announcement whose emails could not be queued is released and not pushed", async () => {
  const { client, claimed } = fakeClient({
    announcements: { o: [announcement("a1", "g1")] },
    members: { g1: ["ann"] },
    emails: { ann: "ann@example.test" },
    failQueue: true,
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementPushes(client, [church("o")], { now: NOW, pusher, email: () => buildEmail });

  assertEquals(run.failedItems, [{ org: "o", item: "a1", error: "queued_emails insert failed: queue refused" }]);
  assertEquals(pushes.length, 0);
  assertEquals([...claimed], []);
});
