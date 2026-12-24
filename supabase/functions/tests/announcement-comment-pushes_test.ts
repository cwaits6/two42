// The announcement comment push run against a recording fake: the church
// every chain carries, the claim that keeps each comment to one push, and
// that only the announcement's author is told.

import { assertEquals } from "jsr:@std/assert@1";
import {
  type AnnouncementCommentPushesClient,
  COMMENT_LOOKBACK_MS,
  COMMENT_STALE_CLAIM_MS,
  type CommentRow,
  runAnnouncementCommentPushes,
} from "../_shared/announcement-comment-pushes.ts";
import type { ExpoPusher, PushNotice, PushResult, PushSwitch } from "../_shared/expo-push.ts";
import type { Org } from "../_shared/orgs.ts";

const church = (id: string): Org => ({ id, name: id, timezone: "America/Chicago", branding: null, org_email_domains: [] });

const NOW = new Date("2026-12-02T15:05:00Z");

const comment = (id: string, writer: string, author: string | null = "leader", group = "g1"): CommentRow => ({
  id,
  announcement_id: `a-${id}`,
  author_id: writer,
  announcements: { group_id: group, title: `Title ${id}`, author_id: author },
});

interface Recorded {
  table: string;
  op: string;
  filters: string[];
  rows?: Array<Record<string, unknown>>;
  values?: Record<string, unknown>;
}

interface FakeOptions {
  /** Per org, the comments the window read returns. */
  comments?: Record<string, CommentRow[]>;
  /** Per group, its members' profile ids. */
  members?: Record<string, string[]>;
  pending?: string[];
  failMembersOf?: string;
  staleClaims?: string[];
  attemptedClaims?: string[];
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
        if (table === "announcement_comments") {
          const all = (options.comments?.[org] ?? [])
            .filter((c) => after === null || c.id > after)
            .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
          return resolve({ data: limit === null ? all : all.slice(0, limit), error: null });
        }
        if (table === "announcement_comment_push_sends" && recorded.op === "upsert") {
          const fresh = recorded.rows!.map((r) => r.comment_id as string).filter((id) => !claimed.has(id));
          fresh.forEach((id) => claimed.add(id));
          return resolve({ data: fresh.map((comment_id) => ({ comment_id })), error: null });
        }
        if (table === "announcement_comment_push_sends" && recorded.op === "delete") {
          claimed.delete(values.get("comment_id") as string);
          attempted.delete(values.get("comment_id") as string);
          return resolve({ error: null });
        }
        if (table === "announcement_comment_push_sends" && "claimed_at" in recorded.values!) {
          const taken = (values.get("comment_id") as string[]).filter((id) => stale.has(id) && !attempted.has(id));
          taken.forEach((id) => stale.delete(id));
          return resolve({ data: taken.map((comment_id) => ({ comment_id })), error: null });
        }
        if (table === "announcement_comment_push_sends") {
          const id = values.get("comment_id") as string;
          if (!claimed.has(id) || attempted.has(id)) return resolve({ data: [], error: null });
          attempted.add(id);
          return resolve({ data: [{ comment_id: id }], error: null });
        }
        if (table === "group_members") {
          const group = values.get("group_id") as string;
          if (group === options.failMembersOf) return resolve({ data: null, error: { message: "members refused" } });
          const person = values.get("profile_id") as string;
          return resolve({
            data: (options.members?.[group] ?? ["leader"]).includes(person) ? [{ profile_id: person }] : [],
            error: null,
          });
        }
        const id = values.get("id") as string;
        return resolve({ data: options.pending?.includes(id) ? [] : [{ id }], error: null });
      },
    };
    return chain;
  }

  return { client: { from } as unknown as AnnouncementCommentPushesClient, queries, claimed, attempted };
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

Deno.test("every chain carries the church being run, and only the last day's comments are read", async () => {
  const { client, queries } = fakeClient({
    comments: { "org-a": [comment("c1", "ann"), comment("c2", "ben")], "org-b": [comment("c3", "bea")] },
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementCommentPushes(client, [church("org-a"), church("org-b")], { now: NOW, pusher });

  assertEquals(run.comments, 3);
  assertEquals(pushes.map((p) => p.orgId), ["org-a", "org-a", "org-b"]);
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
    `created_at>=${new Date(NOW.getTime() - COMMENT_LOOKBACK_MS).toISOString()}`,
  ]);
});

Deno.test("a comment goes to the announcement's author on the Announcements switch, without the comment's text", async () => {
  const { client } = fakeClient({ comments: { o: [comment("c1", "ann")] } });
  const { pusher, pushes } = fakePusher();
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(pushes, [{
    orgId: "o",
    toggle: "announcements",
    notices: [{
      profileId: "leader",
      title: "Title c1",
      body: "New comment on your announcement",
      data: { kind: "announcement", groupId: "g1", announcementId: "a-c1" },
    }],
  }]);
});

Deno.test("the author's own comment, and one on an announcement with no author, claim and push nothing", async () => {
  const { client, queries } = fakeClient({
    comments: { o: [comment("c1", "leader"), comment("c2", "ann", null)] },
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.comments, 0);
  assertEquals(pushes.length, 0);
  assertEquals(queries.map((q) => q.table), ["announcement_comments"]);
});

Deno.test("an author who left the group or is pending is not told, and the comment is not looked at again", async () => {
  const { client, claimed } = fakeClient({
    comments: { o: [comment("c1", "ann", "gone", "g1"), comment("c2", "ann", "pat", "g2")] },
    members: { g1: ["ann"], g2: ["ann", "pat"] },
    pending: ["pat"],
  });
  const first = fakePusher();
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher: first.pusher });
  const second = fakePusher();
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher: second.pusher });

  assertEquals(first.pushes.length + second.pushes.length, 0);
  assertEquals([...claimed], ["c1", "c2"]);
});

Deno.test("a second firing pushes nothing new", async () => {
  const { client, claimed } = fakeClient({ comments: { o: [comment("c1", "ann")] } });
  const first = fakePusher();
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher: first.pusher });
  const second = fakePusher();
  const run = await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher: second.pusher });

  assertEquals(first.pushes.length, 1);
  assertEquals(second.pushes.length, 0);
  assertEquals(run.comments, 0);
  assertEquals([...claimed], ["c1"]);
});

Deno.test("a comment that fails is released for the next firing and the others still go", async () => {
  const { client, queries, claimed } = fakeClient({
    comments: { o: [comment("c1", "ann", "leader", "g1"), comment("c2", "ben", "leader", "g2")] },
    failMembersOf: "g1",
  });
  const { pusher, pushes } = fakePusher();
  const run = await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.failedItems, [{ org: "o", item: "c1", error: "group_members query failed: members refused" }]);
  assertEquals(pushes.map((p) => p.notices[0].data), [{ kind: "announcement", groupId: "g2", announcementId: "a-c2" }]);
  assertEquals([...claimed], ["c2"]);
  assertEquals(
    queries.filter((q) => q.op === "delete").map((q) => q.filters),
    [["org_id=o", "comment_id=c1"]],
  );
});

Deno.test("a comment Expo accepted no push of is released for the next firing", async () => {
  const { client, claimed } = fakeClient({ comments: { o: [comment("c1", "ann")] } });
  const { pusher } = fakePusher((notices) => ({ sent: 0, failed: notices.length, unknown: 0 }));
  const run = await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.comments, 0);
  assertEquals(run.failedItems, [{ org: "o", item: "c1", error: "Expo accepted none of 1 push(es)" }]);
  assertEquals([...claimed], []);
});

Deno.test("a comment whose send got no answer keeps its claim", async () => {
  const { client, queries, claimed } = fakeClient({ comments: { o: [comment("c1", "ann")] } });
  const { pusher } = fakePusher((notices) => ({ sent: 0, failed: 0, unknown: notices.length }));
  const run = await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(run.failedItems, [{ org: "o", item: "c1", error: "0 push(es) failed, 1 unconfirmed" }]);
  assertEquals([...claimed], ["c1"]);
  assertEquals(queries.filter((q) => q.op === "delete").length, 0);
});

Deno.test("a stale claim never attempted is taken over, an attempted one is not", async () => {
  const { client, queries } = fakeClient({
    comments: { o: [comment("c1", "ann"), comment("c2", "ben")] },
    staleClaims: ["c1"],
    attemptedClaims: ["c2"],
  });
  const { pusher, pushes } = fakePusher();
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher });

  assertEquals(pushes.map((p) => p.notices[0].data), [{ kind: "announcement", groupId: "g1", announcementId: "a-c1" }]);
  assertEquals(queries.find((q) => q.op === "update" && "claimed_at" in q.values!)?.filters, [
    "org_id=o",
    "attempted_at is null",
    `claimed_at<${new Date(NOW.getTime() - COMMENT_STALE_CLAIM_MS).toISOString()}`,
    'comment_id in ["c1","c2"]',
  ]);
});

Deno.test("a firing out of time leaves the rest claimed and unattempted", async () => {
  const { client, attempted, claimed } = fakeClient({ comments: { o: [comment("c1", "ann"), comment("c2", "ben")] } });
  const { pusher, pushes } = fakePusher();
  let left = 1;
  await runAnnouncementCommentPushes(client, [church("o")], { now: NOW, pusher, remainingMs: () => left-- });

  assertEquals(pushes.length, 1);
  assertEquals([...claimed], ["c1", "c2"]);
  assertEquals([...attempted], ["c1"]);
});
