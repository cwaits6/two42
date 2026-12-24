// The queued email run against an in-memory queue: the church every chain
// carries, the claim, and what each answer from Resend does to a row.

import { assertEquals } from "jsr:@std/assert@1";
import {
  BATCH,
  endOfLocalDay,
  type KeepClient,
  MAX_ATTEMPTS,
  QUEUED_EMAIL_EXPIRY_MS,
  type QueuedEmail,
  type QueuedEmailsClient,
  runQueuedEmails,
  sendOrKeep,
  STALE_CLAIM_MS,
} from "../_shared/email-queue.ts";
import { selected } from "./selected.ts";
import type { Org } from "../_shared/orgs.ts";
import { nextQuotaReset } from "../_shared/rate-limit.ts";
import type { SendOutcome } from "../_shared/serving-hourly.ts";

const church = (id: string): Org => ({ id, name: id, timezone: "America/Chicago", branding: null, org_email_domains: [] });

const NOW = new Date("2026-12-08T15:05:00Z");

interface Row {
  id: string;
  org_id: string;
  profile_id: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  send_after: string;
  expires_at: string;
  claimed_at: string | null;
  attempts: number;
  created_at: string;
  event_id: string | null;
  event_date: string | null;
}

let serial = 0;
function row(org: string, over: Partial<Row> = {}): Row {
  serial++;
  const id = over.id ?? `r${String(serial).padStart(4, "0")}`;
  return {
    id,
    org_id: org,
    profile_id: `p-${id}`,
    payload: { to: `${id}@example.test` },
    idempotency_key: `key/${id}`,
    send_after: new Date(NOW.getTime() - 60_000).toISOString(),
    expires_at: new Date(NOW.getTime() + 86_400_000).toISOString(),
    claimed_at: null,
    attempts: 0,
    created_at: new Date(NOW.getTime() - 3_600_000 + serial).toISOString(),
    event_id: null,
    event_date: null,
    ...over,
  };
}

interface Recorded {
  op: string;
  filters: string[];
}

/**
 * `isOn` answers each check of an event's date: the due read's, then the one
 * before the send. `outdated` names the event emails the database would find
 * no longer hold.
 */
function fakeQueue(
  rows: Row[],
  { isOn = () => true, outdated, failPrune }: {
    isOn?: (eventId: string, check: "due" | "send") => boolean | Error;
    outdated?: string[];
    failPrune?: boolean;
  } = {},
) {
  const queries: Recorded[] = [];

  function unclaimed(r: Row, orFilter: string): boolean {
    const stale = /claimed_at\.lt\."([^"]+)"/.exec(orFilter)![1];
    return r.claimed_at === null || r.claimed_at < stale;
  }

  function from() {
    const recorded: Recorded = { op: "select", filters: [] };
    queries.push(recorded);
    let values: Record<string, unknown> | null = null;
    const preds: Array<(r: Row) => boolean> = [];
    let columns = "";
    const chain = {
      select: (names: string) => {
        columns = names;
        return chain;
      },
      update: (v: Record<string, unknown>) => {
        recorded.op = "update";
        values = v;
        return chain;
      },
      delete: () => {
        recorded.op = "delete";
        return chain;
      },
      eq: (c: string, v: unknown) => {
        recorded.filters.push(`${c}=${String(v)}`);
        preds.push((r) => (r as unknown as Record<string, unknown>)[c] === v);
        return chain;
      },
      in: (c: string, list: readonly string[]) => {
        recorded.filters.push(`${c} in ${list.length}`);
        preds.push((r) => list.includes((r as unknown as Record<string, string>)[c]));
        return chain;
      },
      lt: (c: string, v: string) => {
        recorded.filters.push(`${c}<${v}`);
        preds.push((r) => (r as unknown as Record<string, string>)[c] < v);
        return chain;
      },
      or: (f: string) => {
        recorded.filters.push(`or(${f})`);
        preds.push((r) => unclaimed(r, f));
        return chain;
      },
      then(resolve: (v: unknown) => unknown) {
        const hit = rows.filter((r) => preds.every((p) => p(r)));
        if (recorded.op === "delete") {
          for (const r of hit) rows.splice(rows.indexOf(r), 1);
        } else if (recorded.op === "update") {
          for (const r of hit) Object.assign(r, values);
        }
        return resolve({ data: selected(hit, columns), error: null });
      },
    };
    return chain;
  }

  function rpc(fn: string, args: Record<string, string>) {
    queries.push({ op: fn, filters: [`org_id=${args._org_id}`] });
    if (fn === "event_date_is_on") {
      const on = isOn(args._event_id, "send");
      return Promise.resolve(
        on instanceof Error ? { data: null, error: { message: on.message } } : { data: on, error: null },
      );
    }
    if (fn === "queued_event_emails_prune") {
      if (failPrune) return Promise.resolve({ data: null, error: { message: "boom" } });
      const gone = rows.filter((r) => r.org_id === args._org_id && outdated?.includes(r.id));
      for (const r of gone) rows.splice(rows.indexOf(r), 1);
      return Promise.resolve({ data: gone.length, error: null });
    }
    const due = rows
      .filter((r) =>
        r.org_id === args._org_id && r.send_after <= args._now &&
        (r.claimed_at === null || r.claimed_at < args._stale_before) &&
        (r.event_id === null || isOn(r.event_id, "due") === true)
      )
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      .slice(0, Number(args._limit));
    return Promise.resolve({ data: due.map((r) => ({ id: r.id })), error: null });
  }

  const client = { from, rpc } as unknown as QueuedEmailsClient;
  return { client, queries };
}

function sender(answer: (email: QueuedEmail, n: number) => SendOutcome = () => "sent") {
  const sent: QueuedEmail[] = [];
  return {
    sent,
    send: (email: QueuedEmail) => {
      sent.push(email);
      return Promise.resolve(answer(email, sent.length));
    },
  };
}

Deno.test("every chain carries the church being run", async () => {
  const rows = [row("org-a"), row("org-b")];
  const { client, queries } = fakeQueue(rows);
  const { send } = sender();
  await runQueuedEmails(client, [church("org-a"), church("org-b")], { now: NOW, send });

  for (const q of queries) assertEquals(q.filters.some((f) => f.startsWith("org_id=")), true);
});

Deno.test("due rows are sent oldest first under their own key, and deleted once sent", async () => {
  const rows = [row("o", { id: "late", created_at: "2026-12-08T14:00:00Z" }), row("o", { id: "early", created_at: "2026-12-08T13:00:00Z" })];
  const { client } = fakeQueue(rows);
  const { send, sent } = sender();
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(sent.map((e) => [e.id, e.idempotency_key]), [["early", "key/early"], ["late", "key/late"]]);
  assertEquals(run.sent, 2);
  assertEquals(rows, []);
});

Deno.test("a row not yet due, or claimed by a firing still running, is left alone", async () => {
  const rows = [
    row("o", { id: "tomorrow", send_after: "2026-12-09T00:00:00Z" }),
    row("o", { id: "held", claimed_at: new Date(NOW.getTime() - 60_000).toISOString() }),
    row("o", { id: "stale", claimed_at: new Date(NOW.getTime() - STALE_CLAIM_MS - 1).toISOString() }),
  ];
  const { client } = fakeQueue(rows);
  const { send, sent } = sender();
  await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(sent.map((e) => e.id), ["stale"]);
  assertEquals(rows.map((r) => r.id).sort(), ["held", "tomorrow"]);
});

Deno.test("at Resend's quota the rest wait for the next reset and no other church sends", async () => {
  const rows = [row("a", { id: "a1" }), row("a", { id: "a2" }), row("a", { id: "a3" }), row("b", { id: "b1" })];
  const { client } = fakeQueue(rows);
  const { send, sent } = sender((_e, n) => (n === 2 ? "quota" : "sent"));
  const run = await runQueuedEmails(client, [church("a"), church("b")], { now: NOW, send });

  assertEquals(sent.map((e) => e.id), ["a1", "a2"]);
  assertEquals(run.quotaReached, true);
  assertEquals(run.deferred, 2);
  const reset = nextQuotaReset(NOW).toISOString();
  assertEquals(reset, "2026-12-09T00:00:00.000Z");
  assertEquals(
    rows.map((r) => [r.id, r.send_after === reset, r.claimed_at]),
    [["a2", true, null], ["a3", true, null], ["b1", false, null]],
  );
});

Deno.test("a rate limit releases the rest for the next firing without moving them", async () => {
  const rows = [row("o", { id: "x1" }), row("o", { id: "x2" })];
  const before = rows.map((r) => r.send_after);
  const { client } = fakeQueue(rows);
  const { send } = sender(() => "rate_limited");
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(run.quotaReached, false);
  assertEquals(rows.map((r) => [r.send_after, r.claimed_at]), before.map((b) => [b, null]));
});

Deno.test("a refused row is tried again later, and dropped after its last try", async () => {
  const rows = [row("o", { id: "again" }), row("o", { id: "last", attempts: MAX_ATTEMPTS - 1 })];
  const { client } = fakeQueue(rows);
  const { send } = sender(() => "retry");
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(run.dropped, 1);
  assertEquals(rows.map((r) => [r.id, r.attempts, r.claimed_at]), [["again", 1, null]]);
});

Deno.test("an expired row is deleted unsent", async () => {
  const rows = [row("o", { id: "old", expires_at: new Date(NOW.getTime() - 1).toISOString() }), row("o", { id: "fresh" })];
  const { client } = fakeQueue(rows);
  const { send, sent } = sender();
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(run.expired, 1);
  assertEquals(sent.map((e) => e.id), ["fresh"]);
});

Deno.test("one firing sends at most a batch per church", async () => {
  const rows = Array.from({ length: BATCH + 5 }, () => row("o"));
  const { client } = fakeQueue(rows);
  const { send, sent } = sender();
  await runQueuedEmails(client, [church("o")], { now: NOW, send });

  assertEquals(sent.length, BATCH);
  assertEquals(rows.length, 5);
});

Deno.test("out of time, the claimed rows are released", async () => {
  const rows = [row("o", { id: "t1" }), row("o", { id: "t2" })];
  const { client } = fakeQueue(rows);
  let left = 1;
  const { send, sent } = sender(() => {
    left = 0;
    return "sent";
  });
  await runQueuedEmails(client, [church("o")], { now: NOW, send, remainingMs: () => left });

  assertEquals(sent.map((e) => e.id), ["t1"]);
  assertEquals(rows.map((r) => [r.id, r.claimed_at]), [["t2", null]]);
});

const REMINDER = { event_id: "ev", event_date: "2026-12-10" };

Deno.test("a reminder for a cancelled date waits in the queue, and goes once the date is on again", async () => {
  const rows = [row("o", { id: "reminder", ...REMINDER }), row("o", { id: "other" })];
  let on = false;
  const { client } = fakeQueue(rows, { isOn: () => on });
  const { send, sent } = sender();
  await runQueuedEmails(client, [church("o")], { now: NOW, send });
  assertEquals(sent.map((e) => e.id), ["other"]);
  assertEquals(rows.map((r) => [r.id, r.claimed_at, r.attempts]), [["reminder", null, 0]]);

  on = true;
  await runQueuedEmails(client, [church("o")], { now: NOW, send });
  await runQueuedEmails(client, [church("o")], { now: NOW, send });
  assertEquals(sent.map((e) => e.id), ["other", "reminder"]);
  assertEquals(rows, []);
});

for (const [name, answer, failures] of [
  ["a date cancelled after the claim", false, 0],
  ["a check that fails", new Error("down"), 1],
] as const) {
  Deno.test(`${name} sends no reminder and releases the row with its tries`, async () => {
    const rows = [row("o", { id: "reminder", attempts: 2, ...REMINDER }), row("o", { id: "other" })];
    const { client } = fakeQueue(rows, { isOn: (_id, check) => check === "due" || answer });
    const { send, sent } = sender();
    const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });
    assertEquals(sent.map((e) => e.id), ["other"]);
    assertEquals(rows.map((r) => [r.id, r.claimed_at, r.attempts]), [["reminder", null, 2]]);
    assertEquals(run.failedItems.length, failures);
  });
}

function keeper(fail = false) {
  const kept: Record<string, unknown>[] = [];
  const client: KeepClient = {
    from: () => ({
      upsert: (values) => {
        kept.push(values);
        return Promise.resolve({ error: fail ? { message: "boom", code: "XX000" } : null });
      },
    }),
  };
  return { client, kept };
}

const EMAIL = { apiKey: "k", payload: { to: ["a@example.test"] }, refId: "p1", orgId: "o", profileId: "p1" };

Deno.test("under the quota an email is sent and nothing is kept", async () => {
  const { client, kept } = keeper();
  const gate = { reached: false };
  assertEquals(await sendOrKeep(client, EMAIL, { now: NOW, gate, send: () => Promise.resolve("sent") }), "sent");
  assertEquals(kept, []);
  assertEquals(gate.reached, false);
});

Deno.test("at the quota the email is kept for the reset, and later emails skip Resend", async () => {
  const { client, kept } = keeper();
  const gate = { reached: false };
  let asked = 0;
  const send = () => {
    asked++;
    return Promise.resolve("quota" as SendOutcome);
  };
  assertEquals(await sendOrKeep(client, { ...EMAIL, idempotencyKey: "r/1" }, { now: NOW, gate, send }), "sent");
  assertEquals(await sendOrKeep(client, { ...EMAIL, orgId: "o2", profileId: null }, { now: NOW, gate, send }), "sent");
  assertEquals(asked, 1);
  assertEquals(gate.reached, true);
  assertEquals(kept.map((k) => [k.org_id, k.profile_id, k.send_after, k.expires_at]), [
    ["o", "p1", nextQuotaReset(NOW).toISOString(), new Date(NOW.getTime() + QUEUED_EMAIL_EXPIRY_MS).toISOString()],
    ["o2", null, nextQuotaReset(NOW).toISOString(), new Date(NOW.getTime() + QUEUED_EMAIL_EXPIRY_MS).toISOString()],
  ]);
  assertEquals(kept[0].idempotency_key, "r/1");
});

Deno.test("event emails that no longer hold are dropped before any is claimed", async () => {
  const rows = [row("o", { id: "answered" }), row("o", { id: "other" }), row("p", { id: "answered-p" })];
  const { client, queries } = fakeQueue(rows, { outdated: ["answered"] });
  const { send, sent } = sender();
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });
  assertEquals(sent.map((e) => e.id), ["other"]);
  assertEquals([run.outdated, run.sent], [1, 1]);
  assertEquals(rows.map((r) => r.id), ["answered-p"]);
  const ops = queries.map((q) => q.op);
  assertEquals(ops.indexOf("queued_event_emails_prune") < ops.indexOf("update"), true);
});

Deno.test("when that check fails nothing of the church's is sent, and the rows wait", async () => {
  const rows = [row("o", { id: "r" })];
  const { client } = fakeQueue(rows, { failPrune: true });
  const { send, sent } = sender();
  const run = await runQueuedEmails(client, [church("o")], { now: NOW, send });
  assertEquals(sent, []);
  assertEquals(run.failed.map((f) => f.org), ["o"]);
  assertEquals(rows.map((r) => r.claimed_at), [null]);
});

Deno.test("a kept event email carries what it is about, and any other email does not", async () => {
  const { client, kept } = keeper();
  const event = { eventId: "e", occurrenceDate: "2026-12-10", message: "request" as const, about: ["sam"] };
  await sendOrKeep(client, { ...EMAIL, event }, { now: NOW, gate: { reached: true } });
  await sendOrKeep(client, EMAIL, { now: NOW, gate: { reached: true } });
  assertEquals(
    [kept[0].event_id, kept[0].event_date, kept[0].event_message, kept[0].event_about],
    ["e", "2026-12-10", "request", ["sam"]],
  );
  assertEquals("event_id" in kept[1], false);
});

Deno.test("an email that lapses before the reset is not kept", async () => {
  const { client, kept } = keeper();
  const gate = { reached: true };
  const expiresAt = new Date(nextQuotaReset(NOW).getTime() - 1);
  assertEquals(await sendOrKeep(client, { ...EMAIL, expiresAt }, { now: NOW, gate }), "retry");
  assertEquals(kept, []);
});

Deno.test("a kept email expires when its own date passes", async () => {
  const { client, kept } = keeper();
  const expiresAt = new Date("2026-12-10T12:00:00Z");
  await sendOrKeep(client, { ...EMAIL, expiresAt }, { now: NOW, gate: { reached: true } });
  assertEquals(kept[0].expires_at, expiresAt.toISOString());
});

Deno.test("a keep that fails answers quota", async () => {
  const { client } = keeper(true);
  assertEquals(await sendOrKeep(client, EMAIL, { now: NOW, gate: { reached: true } }), "quota");
});

Deno.test("the end of a local day is its last second in that zone", () => {
  assertEquals(endOfLocalDay("2026-12-08", "America/Chicago").toISOString(), "2026-12-09T05:59:59.000Z");
  assertEquals(endOfLocalDay("2026-07-04", "America/New_York").toISOString(), "2026-07-05T03:59:59.000Z");
  assertEquals(endOfLocalDay("2026-12-08", "UTC").toISOString(), "2026-12-08T23:59:59.000Z");
});
