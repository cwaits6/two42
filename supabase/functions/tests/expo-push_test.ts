// The Expo push sender against a mocked fetch and a recording fake client:
// batches, the phone switches, the church every chain carries, and phones
// Expo reports gone.

import { assertEquals } from "jsr:@std/assert@1";
import { createExpoPusher, type PushDevicesClient, type PushNotice } from "../_shared/expo-push.ts";

interface Device {
  org: string;
  profile: string;
  token: string;
  event_reminders?: boolean;
  announcements?: boolean;
  paused?: boolean;
  /** Its sign-in has ended. */
  signedOut?: boolean;
}

interface Recorded {
  op: "select" | "delete";
  filters: string[];
}

/** `maxRows` stands in for a project's PostgREST row cap; `signInsUnread` fails the question of who is signed in. */
function fakeClient(devices: Device[], opts: { maxRows?: number; signInsUnread?: "error" | "throws" } = {}) {
  const queries: Recorded[] = [];
  const signInsAsked: Array<{ _org_id: string; _tokens: string[] }> = [];
  const client = {
    rpc(_fn: string, args: { _org_id: string; _tokens: string[] }) {
      signInsAsked.push(args);
      if (opts.signInsUnread === "throws") throw new Error("no answer");
      if (opts.signInsUnread === "error") return Promise.resolve({ data: null, error: { message: "down" } });
      const live = devices.filter((d) => d.org === args._org_id && args._tokens.includes(d.token) && !d.signedOut);
      return Promise.resolve({ data: live.map((d) => d.token), error: null });
    },
    from() {
      const start = (op: Recorded["op"]) => {
        const recorded: Recorded = { op, filters: [] };
        queries.push(recorded);
        const values = new Map<string, unknown>();
        let limit: number | null = null;
        let after: string | null = null;
        const chain = {
          order() {
            return chain;
          },
          limit(count: number) {
            limit = count;
            return chain;
          },
          gt(column: string, value: string) {
            recorded.filters.push(`${column}>${value}`);
            after = value;
            return chain;
          },
          eq(column: string, value: unknown) {
            recorded.filters.push(`${column}=${String(value)}`);
            values.set(column, value);
            return chain;
          },
          in(column: string, list: readonly string[]) {
            recorded.filters.push(`${column} in ${JSON.stringify(list)}`);
            values.set(column, list);
            return chain;
          },
          select() {
            return chain;
          },
          then(resolve: (v: unknown) => unknown) {
            if (op === "delete") {
              const tokens = values.get("expo_push_token") as string[];
              const deleted = devices.filter((d) => d.org === values.get("org_id") && tokens.includes(d.token));
              return resolve({ data: deleted.map((d) => ({ expo_push_token: d.token })), error: null });
            }
            const rows = devices.filter((d) =>
              (after === null || d.token > after) &&
              d.org === values.get("org_id") &&
              (d.paused ?? false) === values.get("is_paused") &&
              (!values.has("profile_id") || (values.get("profile_id") as string[]).includes(d.profile)) &&
              (!values.has("expo_push_token") || (values.get("expo_push_token") as string[]).includes(d.token)) &&
              (!values.has("event_reminders") || (d.event_reminders ?? true)) &&
              (!values.has("announcements") || (d.announcements ?? true))
            );
            const data = rows
              .map((d) => ({ id: d.token, profile_id: d.profile, expo_push_token: d.token }))
              .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
            const cap = Math.min(limit ?? Infinity, opts.maxRows ?? Infinity);
            return resolve({ data: data.slice(0, cap), error: null });
          },
        };
        return chain;
      };
      return { select: () => start("select"), delete: () => start("delete") };
    },
  } as unknown as PushDevicesClient;
  return { client, queries, signInsAsked };
}

type Ticket = { status: "ok"; id: string } | { status: "error"; details: { error: string } };

/**
 * Expo's two endpoints. `ticket` answers each sent message; `receiptsGone`
 * names the ticket ids whose receipt says the phone is gone, `receiptsFailed`
 * those whose receipt reports any other error.
 */
function expo(opts: {
  ticket?: (to: string, n: number) => Ticket;
  receiptsGone?: string[];
  receiptsFailed?: string[];
  sendStatus?: number;
} = {}) {
  const sends: Array<Array<{ to: string; title: string; body: string; data: unknown }>> = [];
  const receiptRequests: string[][] = [];
  const headers: Headers[] = [];
  let n = 0;
  const fetchFn = ((url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers));
    const body = JSON.parse(init.body as string);
    if (url.endsWith("/push/send")) {
      sends.push(body);
      if (opts.sendStatus) return Promise.resolve(new Response("{}", { status: opts.sendStatus }));
      const data = body.map((m: { to: string }) => {
        const ticket = opts.ticket?.(m.to, n) ?? { status: "ok", id: `t-${m.to}-${n}` };
        n++;
        return ticket;
      });
      return Promise.resolve(Response.json({ data }));
    }
    receiptRequests.push(body.ids);
    const data = Object.fromEntries(
      (body.ids as string[]).map((id) => [
        id,
        opts.receiptsGone?.includes(id)
          ? { status: "error", details: { error: "DeviceNotRegistered" } }
          : opts.receiptsFailed?.includes(id)
          ? { status: "error", details: { error: "InvalidCredentials" } }
          : { status: "ok" },
      ]),
    );
    return Promise.resolve(Response.json({ data }));
  }) as unknown as typeof fetch;
  return { fetchFn, sends, receiptRequests, headers };
}

const notice = (profileId: string): PushNotice => ({
  profileId,
  title: "Supper",
  body: "Tomorrow at 6:00 PM",
  data: { kind: "event_reminder", groupId: "g1", eventId: "e1" },
});

Deno.test("messages go to Expo in batches of 100", async () => {
  const devices = Array.from({ length: 250 }, (_, i) => ({ org: "org-a", profile: `p${i}`, token: `ExponentPushToken[${i}]` }));
  const { client } = fakeClient(devices);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "event_reminders", devices.map((d) => notice(d.profile)));

  assertEquals(sends.map((batch) => batch.length), [100, 100, 50]);
  assertEquals(pusher.totals, { sent: 250, failed: 0, unknown: 0, forgotten: 0 });
});

Deno.test("each phone a person has gets the notice, with its data for the app", async () => {
  const { client } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann-1]" },
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann-2]" },
  ]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "event_reminders", [notice("ann"), notice("bob")]);

  assertEquals(sends[0].map((m) => m.to), ["ExponentPushToken[ann-1]", "ExponentPushToken[ann-2]"]);
  assertEquals(sends[0][0].data, { kind: "event_reminder", groupId: "g1", eventId: "e1" });
  assertEquals(sends[0][0].title, "Supper");
});

const sealed = (profileId: string): PushNotice => ({
  profileId,
  title: "",
  body: "New message",
  data: { kind: "message", conversationId: "c1", seq: 7, ciphertext: "aGVsbG8=" },
  signedOutData: { kind: "message", conversationId: "c1", seq: 7 },
});

Deno.test("a phone whose sign-in has ended gets the notice without what it could open", async () => {
  const { client, signInsAsked } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann-1]" },
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann-2]", signedOut: true },
  ]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", null, [sealed("ann")]);

  assertEquals(sends[0].map((m) => m.data), [
    { kind: "message", conversationId: "c1", seq: 7, ciphertext: "aGVsbG8=" },
    { kind: "message", conversationId: "c1", seq: 7 },
  ]);
  assertEquals(signInsAsked, [{ _org_id: "org-a", _tokens: ["ExponentPushToken[ann-1]", "ExponentPushToken[ann-2]"] }]);
  assertEquals(pusher.totals.sent, 2);
});

for (const signInsUnread of ["error", "throws"] as const) {
  Deno.test(`when nobody can say who is signed in (${signInsUnread}), every phone gets the notice without it`, async () => {
    const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }], { signInsUnread });
    const { fetchFn, sends } = expo();
    const pusher = createExpoPusher(client, { fetch: fetchFn });

    await pusher.push("org-a", null, [sealed("ann")]);

    assertEquals(sends[0][0].data, { kind: "message", conversationId: "c1", seq: 7 });
  });
}

Deno.test("a notice with nothing to hide doesn't ask who is signed in", async () => {
  const { client, signInsAsked } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]", signedOut: true }]);
  const { fetchFn, sends } = expo();
  await createExpoPusher(client, { fetch: fetchFn }).push("org-a", "event_reminders", [notice("ann")]);
  assertEquals(sends[0][0].data, notice("ann").data);
  assertEquals(signInsAsked, []);
});

Deno.test("a phone with the kind's switch off gets nothing, and the other switch does not matter", async () => {
  const { client, queries } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]", event_reminders: false },
    { org: "org-a", profile: "bob", token: "ExponentPushToken[bob]", announcements: false },
  ]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "event_reminders", [notice("ann"), notice("bob")]);

  assertEquals(sends.flat().map((m) => m.to), ["ExponentPushToken[bob]"]);
  assertEquals(queries[0].filters, ["org_id=org-a", "is_paused=false", 'profile_id in ["ann","bob"]', "event_reminders=true"]);
});

Deno.test("a push with no switch reaches a phone with every switch off, in its own church only", async () => {
  const { client, queries } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]", event_reminders: false, announcements: false },
    { org: "org-b", profile: "ann", token: "ExponentPushToken[other]" },
  ]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", null, [notice("ann")]);

  assertEquals(sends.flat().map((m) => m.to), ["ExponentPushToken[ann]"]);
  assertEquals(queries.every((q) => q.filters.includes("org_id=org-a")), true);
  assertEquals(queries.some((q) => q.filters.some((f) => f.endsWith("=true"))), false);
});

Deno.test("nobody with a phone sends nothing", async () => {
  const { client } = fakeClient([]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);
  await pusher.push("org-a", "announcements", []);
  await pusher.finish();

  assertEquals(sends.length, 0);
});

Deno.test("receipts are read at the end, and a phone Expo reports gone is forgotten in its own church, not failed", async () => {
  const { client, queries } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" },
    { org: "org-b", profile: "bob", token: "ExponentPushToken[bob]" },
    { org: "org-b", profile: "cat", token: "ExponentPushToken[cat]" },
  ]);
  const { fetchFn, receiptRequests } = expo({
    receiptsGone: ["t-ExponentPushToken[bob]-1"],
    ticket: (to, n) =>
      to === "ExponentPushToken[cat]"
        ? { status: "error", details: { error: "DeviceNotRegistered" } }
        : { status: "ok", id: `t-${to}-${n}` },
  });
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);
  await pusher.push("org-b", "announcements", [notice("bob"), notice("cat")]);
  assertEquals(receiptRequests.length, 0);
  await pusher.finish();

  assertEquals(receiptRequests, [["t-ExponentPushToken[ann]-0", "t-ExponentPushToken[bob]-1"]]);
  const deletes = queries.filter((q) => q.op === "delete").map((q) => q.filters);
  assertEquals(deletes, [["org_id=org-b", 'expo_push_token in ["ExponentPushToken[cat]","ExponentPushToken[bob]"]']]);
  assertEquals(pusher.totals, { sent: 1, failed: 0, unknown: 0, forgotten: 2 });
});

Deno.test("a receipt reporting any other error counts the push as failed, not sent, and keeps the phone", async () => {
  const { client, queries } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" },
    { org: "org-a", profile: "bob", token: "ExponentPushToken[bob]" },
  ]);
  const { fetchFn } = expo({ receiptsFailed: ["t-ExponentPushToken[bob]-1"] });
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  assertEquals(await pusher.push("org-a", "announcements", [notice("ann"), notice("bob")]), { sent: 2, failed: 0, unknown: 0 });
  await pusher.finish();

  assertEquals(pusher.totals, { sent: 1, failed: 1, unknown: 0, forgotten: 0 });
  assertEquals(queries.filter((q) => q.op === "delete").length, 0);
});

Deno.test("a refused batch counts as failed and the run goes on", async () => {
  const { client, queries } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const { fetchFn, receiptRequests } = expo({ sendStatus: 503 });
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  assertEquals(await pusher.push("org-a", "event_reminders", [notice("ann")]), { sent: 0, failed: 1, unknown: 0 });
  await pusher.finish();

  assertEquals(pusher.totals, { sent: 0, failed: 1, unknown: 0, forgotten: 0 });
  assertEquals(receiptRequests.length, 0);
  assertEquals(queries.filter((q) => q.op === "delete").length, 0);
});

Deno.test("a send with no answer counts as unknown, not failed", async () => {
  const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const fetchFn = (() => Promise.reject(new DOMException("timed out", "TimeoutError"))) as unknown as typeof fetch;
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  assertEquals(await pusher.push("org-a", "announcements", [notice("ann")]), { sent: 0, failed: 0, unknown: 1 });
  await pusher.finish();

  assertEquals(pusher.totals, { sent: 0, failed: 0, unknown: 1, forgotten: 0 });
});

Deno.test("every page of a person's phones is read, each page after the last phone read", async () => {
  const many = Array.from({ length: 1001 }, (_, i) => ({ org: "org-a", profile: "ann", token: `ExponentPushToken[${String(i).padStart(4, "0")}]` }));
  const { client, queries } = fakeClient(many);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);

  assertEquals(sends.flat().length, 1001);
  assertEquals(queries[1].filters.at(-1), "id>ExponentPushToken[0999]");
});

Deno.test("a malformed ticket counts as unknown, and the batches before it keep their sends", async () => {
  const devices = Array.from({ length: 101 }, (_, i) => ({ org: "org-a", profile: `p${i}`, token: `ExponentPushToken[${i}]` }));
  const { client } = fakeClient(devices);
  let batch = 0;
  const fetchFn = ((url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (!url.endsWith("/push/send")) return Promise.resolve(Response.json({ data: {} }));
    batch++;
    const data = batch === 1 ? body.map((_: unknown, i: number) => ({ status: "ok", id: `t${i}` })) : [null];
    return Promise.resolve(Response.json({ data }));
  }) as unknown as typeof fetch;
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  assertEquals(
    await pusher.push("org-a", "announcements", devices.map((d) => notice(d.profile))),
    { sent: 100, failed: 0, unknown: 1 },
  );
});

Deno.test("the access token is sent only when one is set", async () => {
  const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const withToken = expo();
  await createExpoPusher(client, { fetch: withToken.fetchFn, accessToken: "expo-secret" })
    .push("org-a", "event_reminders", [notice("ann")]);
  const without = expo();
  await createExpoPusher(client, { fetch: without.fetchFn })
    .push("org-a", "event_reminders", [notice("ann")]);

  assertEquals(withToken.headers[0].get("Authorization"), "Bearer expo-secret");
  assertEquals(without.headers[0].get("Authorization"), null);
});

Deno.test("a row cap below the page size still reads every phone", async () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ org: "org-a", profile: "ann", token: `ExponentPushToken[${i}]` }));
  const { client } = fakeClient(many, { maxRows: 2 });
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);

  assertEquals(sends.flat().length, 5);
});

Deno.test("a phone that changes hands while earlier batches go out is not sent the old notice", async () => {
  const devices = Array.from({ length: 101 }, (_, i) => ({ org: "org-a", profile: `p${i}`, token: `ExponentPushToken[${String(i).padStart(3, "0")}]` }));
  const { client } = fakeClient(devices);
  const inner = expo();
  const fetchFn = ((url: string, init: RequestInit) => {
    const answer = inner.fetchFn(url, init);
    // The last phone signs in as someone else once the first batch is out.
    devices[100].profile = "someone-else";
    return answer;
  }) as unknown as typeof fetch;
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  const result = await pusher.push("org-a", "event_reminders", devices.map((d) => notice(d.profile)));

  assertEquals(inner.sends.map((batch) => batch.length), [100]);
  assertEquals(result, { sent: 100, failed: 0, unknown: 0 });
});

Deno.test("receipts that cannot be read leave their pushes unconfirmed, not sent", async () => {
  const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const inner = expo();
  const fetchFn = ((url: string, init: RequestInit) =>
    url.endsWith("/push/send")
      ? inner.fetchFn(url, init)
      : Promise.resolve(new Response("{}", { status: 503 }))) as unknown as typeof fetch;
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);
  await pusher.finish();

  assertEquals(pusher.totals, { sent: 0, failed: 0, unknown: 1, forgotten: 0 });
});

Deno.test("a gone phone that has since moved to another church is not counted as forgotten", async () => {
  const devices = [{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }];
  const { client } = fakeClient(devices);
  const { fetchFn } = expo({ receiptsGone: ["t-ExponentPushToken[ann]-0"] });
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  await pusher.push("org-a", "announcements", [notice("ann")]);
  devices[0].org = "org-b";
  await pusher.finish();

  assertEquals(pusher.totals, { sent: 0, failed: 0, unknown: 0, forgotten: 0 });
});

Deno.test("past the run's deadline a batch is not sent and counts as failed, and receipts are left unconfirmed", async () => {
  const { client } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" },
  ]);
  const { fetchFn, sends, receiptRequests } = expo();
  let left = 1_000;
  const pusher = createExpoPusher(client, { fetch: fetchFn, remainingMs: () => left });

  await pusher.push("org-a", "announcements", [notice("ann")]);
  left = 0;
  assertEquals(await pusher.push("org-a", "announcements", [notice("ann")]), { sent: 0, failed: 1, unknown: 0 });
  await pusher.finish();

  assertEquals(sends.length, 1);
  assertEquals(receiptRequests.length, 0);
  assertEquals(pusher.totals, { sent: 0, failed: 1, unknown: 1, forgotten: 0 });
});

Deno.test("a phone with notifications off gets nothing, whatever kind is pushed", async () => {
  const { client } = fakeClient([
    { org: "org-a", profile: "ann", token: "ExponentPushToken[ann]", paused: true },
    { org: "org-a", profile: "bob", token: "ExponentPushToken[bob]" },
  ]);
  const { fetchFn, sends } = expo();
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  for (const toggle of ["event_reminders", "announcements", "messages", null] as const) {
    assertEquals(await pusher.pushEach("org-a", toggle, [notice("ann"), notice("bob")]), ["no_phone", "reached"]);
  }
  assertEquals(new Set(sends.flat().map((m) => m.to)), new Set(["ExponentPushToken[bob]"]));
});

Deno.test("each notice answers for all of its person's phones: any phone that took it is enough", async () => {
  const phone = (profile: string, how: string) => ({ org: "org-a", profile, token: `ExponentPushToken[${profile}-${how}]` });
  const { client } = fakeClient([
    phone("both", "ok"), phone("both", "refused"),
    phone("none", "refused"),
    phone("gone", "gone"),
    phone("mixed", "gone"), phone("mixed", "refused"),
  ]);
  const { fetchFn } = expo({
    ticket: (to, n) =>
      to.includes("-ok") ? { status: "ok", id: `t${n}` }
      : { status: "error", details: { error: to.includes("-gone") ? "DeviceNotRegistered" : "MessageRateExceeded" } },
  });
  const pusher = createExpoPusher(client, { fetch: fetchFn });

  assertEquals(
    await pusher.pushEach("org-a", null, ["both", "none", "gone", "mixed", "nobody"].map(notice)),
    ["reached", "refused", "gone", "refused", "no_phone"],
  );
});

Deno.test("a send with no answer leaves its notices unknown", async () => {
  const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const fetchFn = (() => Promise.reject(new DOMException("timed out", "TimeoutError"))) as unknown as typeof fetch;
  assertEquals(await createExpoPusher(client, { fetch: fetchFn }).pushEach("org-a", null, [notice("ann")]), ["unknown"]);
});

Deno.test("a notice nothing was asked of Expo for is unsent: a request refused whole, or out of time", async () => {
  const { client } = fakeClient([{ org: "org-a", profile: "ann", token: "ExponentPushToken[ann]" }]);
  const refused = createExpoPusher(client, { fetch: expo({ sendStatus: 503 }).fetchFn });
  assertEquals(await refused.pushEach("org-a", null, [notice("ann"), notice("bob")]), ["unsent", "no_phone"]);
  const late = createExpoPusher(client, { fetch: expo().fetchFn, remainingMs: () => 0 });
  assertEquals(await late.pushEach("org-a", null, [notice("ann")]), ["unsent"]);
});

Deno.test("the receipts name the notices that reached nobody after all, and only those", async () => {
  const phone = (profile: string, n: number) => ({ org: "org-a", profile, token: `ExponentPushToken[${profile}-${n}]` });
  const { client } = fakeClient([phone("all", 1), phone("all", 2), phone("one", 1), phone("one", 2), phone("left", 1), phone("fine", 1)]);
  const { fetchFn } = expo({
    ticket: (to) => ({ status: "ok", id: to.slice(18, -1) }),
    receiptsFailed: ["all-1", "all-2", "one-1"],
    receiptsGone: ["left-1"],
  });
  const pusher = createExpoPusher(client, { fetch: fetchFn });
  const notices = ["all", "one", "left", "fine"].map(notice);

  assertEquals(await pusher.pushEach("org-a", null, notices), ["reached", "reached", "reached", "reached"]);
  assertEquals(await pusher.finish(), [
    { notice: notices[0], outcome: "refused" },
    { notice: notices[2], outcome: "gone" },
  ]);
  assertEquals(await pusher.finish(), []);
});
