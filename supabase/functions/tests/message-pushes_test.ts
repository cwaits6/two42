// The message push against a recording fake client and a mocked Expo: the
// church every query carries, who is pushed to, the batches a large chat goes
// out in, and that nothing a person wrote reaches the push or the log.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { createExpoPusher, type PushDevicesClient } from "../_shared/expo-push.ts";
import {
  byteaToBase64,
  CIPHERTEXT_MAX_BASE64,
  FALLBACK_BODY,
  type MessagePushesClient,
  type MessageRow,
  messageNotice,
  parseRequest,
  runMessagePush,
} from "../_shared/message-pushes.ts";
import { logged } from "./logged.ts";

const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER_ORG = "00000000-0000-4000-8000-000000000002";
const MESSAGE = "00000000-0000-4000-8000-0000000000aa";
const CONVERSATION = "00000000-0000-4000-8000-0000000000cc";
// "hello" as the server stores it; the push carries it as base64.
const CIPHERTEXT = "\\x68656c6c6f";

const person = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

interface Device {
  profile: string;
  token: string;
  messages?: boolean;
  /** Its sign-in has ended. */
  signedOut?: boolean;
}

/** A fake of the two reads the push makes, and of push_devices, recording every filter. */
function fakeClient(opts: {
  row?: Partial<MessageRow> | null;
  rowOrg?: string;
  recipients?: string[];
  devices?: Device[];
  maxRows?: number;
}) {
  const filters: string[][] = [];
  const rpcArgs: unknown[] = [];
  const row: MessageRow | null = opts.row === null ? null : {
    id: MESSAGE,
    conversation_id: CONVERSATION,
    seq: 7,
    content_type: "application",
    notify: true,
    ciphertext: CIPHERTEXT,
    ...opts.row,
  };
  const client = {
    from(table: string) {
      const recorded: string[] = [table];
      filters.push(recorded);
      const values = new Map<string, unknown>();
      let after: string | null = null;
      let limit = Infinity;
      const chain = {
        select: () => chain,
        delete: () => chain,
        order: () => chain,
        limit(count: number) {
          limit = count;
          return chain;
        },
        gt(column: string, value: string) {
          recorded.push(`${column}>`);
          after = value;
          return chain;
        },
        eq(column: string, value: unknown) {
          recorded.push(`${column}=${String(value)}`);
          values.set(column, value);
          return chain;
        },
        in(column: string, list: readonly string[]) {
          recorded.push(`${column} in`);
          values.set(column, list);
          return chain;
        },
        maybeSingle() {
          const found = row && values.get("id") === row.id && values.get("org_id") === (opts.rowOrg ?? ORG);
          return Promise.resolve({ data: found ? row : null, error: null });
        },
        then(resolve: (v: unknown) => unknown) {
          const rows = (opts.devices ?? [])
            .filter((d) =>
              values.get("org_id") === ORG &&
              (after === null || d.token > after) &&
              (!values.has("messages") || (d.messages ?? true)) &&
              (!values.has("profile_id") || (values.get("profile_id") as string[]).includes(d.profile)) &&
              (!values.has("expo_push_token") || (values.get("expo_push_token") as string[]).includes(d.token))
            )
            .map((d) => ({ id: d.token, profile_id: d.profile, expo_push_token: d.token }))
            .sort((a, b) => (a.id < b.id ? -1 : 1));
          return resolve({ data: rows.slice(0, Math.min(limit, opts.maxRows ?? Infinity)), error: null });
        },
      };
      return chain;
    },
    rpc(fn: string, args: { _message_id: string; _org_id: string; _tokens: string[] }) {
      if (fn === "push_devices_signed_in") {
        const live = (opts.devices ?? []).filter((d) => args._org_id === ORG && args._tokens.includes(d.token) && !d.signedOut);
        return Promise.resolve({ data: live.map((d) => d.token), error: null });
      }
      rpcArgs.push(args);
      let after: string | null = null;
      let limit = Infinity;
      const chain = {
        gt(_column: string, value: string) {
          after = value;
          return chain;
        },
        order: () => chain,
        limit(count: number) {
          limit = count;
          return chain;
        },
        then(resolve: (v: unknown) => unknown) {
          const all = args._org_id === ORG ? [...(opts.recipients ?? [])].sort() : [];
          const page = all.filter((p) => after === null || p > after).slice(0, Math.min(limit, opts.maxRows ?? Infinity));
          return resolve({ data: page.map((profile_id) => ({ profile_id })), error: null });
        },
      };
      return chain;
    },
  };
  return { client, filters, rpcArgs };
}

function expo() {
  const sends: Array<Array<Record<string, unknown>>> = [];
  let n = 0;
  const fetchFn = ((url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (url.endsWith("/push/send")) {
      sends.push(body);
      return Promise.resolve(Response.json({ data: body.map(() => ({ status: "ok", id: `t${n++}` })) }));
    }
    return Promise.resolve(Response.json({ data: {} }));
  }) as unknown as typeof fetch;
  return { fetchFn, sends };
}

function run(fake: ReturnType<typeof fakeClient>, org = ORG) {
  const mock = expo();
  const pusher = createExpoPusher(fake.client as unknown as PushDevicesClient, { fetch: mock.fetchFn });
  const outcome = runMessagePush(fake.client as unknown as MessagePushesClient, { messageId: MESSAGE, orgId: org }, {
    pusher,
  }).then(async (result) => {
    await pusher.finish();
    return result;
  });
  return { outcome, sends: mock.sends };
}

Deno.test("only a message id and an org id make a request", () => {
  assertEquals(parseRequest({ message_id: MESSAGE, org_id: ORG }), { messageId: MESSAGE, orgId: ORG });
  assertEquals(parseRequest({ message_id: MESSAGE }), null);
  assertEquals(parseRequest({ message_id: "not-an-id", org_id: ORG }), null);
  assertEquals(parseRequest(null), null);
});

Deno.test("a bytea becomes base64", () => {
  assertEquals(byteaToBase64("\\x68656c6c6f"), "aGVsbG8=");
  assertEquals(byteaToBase64("\\x"), "");
  assertEquals(byteaToBase64("68656c6c6f"), null);
});

Deno.test("every query carries the request's church", async () => {
  const fake = fakeClient({ recipients: [person(1)], devices: [{ profile: person(1), token: "a" }] });
  await run(fake).outcome;
  for (const recorded of fake.filters) assert(recorded.includes(`org_id=${ORG}`), `${recorded[0]} has no org_id`);
  assert(fake.rpcArgs.length > 0);
  for (const args of fake.rpcArgs) assertEquals(args, { _message_id: MESSAGE, _org_id: ORG });
});

Deno.test("a row in another church is not found, and nothing is pushed", async () => {
  const { outcome, sends } = run(fakeClient({ rowOrg: OTHER_ORG, recipients: [person(1)] }));
  assertEquals((await outcome).skipped, "missing");
  assertEquals(sends.length, 0);
});

Deno.test("an unmarked row or a commit pushes nothing", async () => {
  for (const row of [{ notify: false }, { content_type: "commit" }]) {
    const { outcome, sends } = run(fakeClient({ row, recipients: [person(1)] }));
    assertEquals((await outcome).skipped, "unmarked");
    assertEquals(sends.length, 0);
  }
});

Deno.test("each recipient's phones with Messages on get the push", async () => {
  const fake = fakeClient({
    recipients: [person(1), person(2)],
    devices: [
      { profile: person(1), token: "a" },
      { profile: person(1), token: "b" },
      { profile: person(2), token: "c", messages: false },
      // Not a recipient: the sender, or someone who muted the conversation.
      { profile: person(3), token: "d" },
    ],
  });
  const { outcome, sends } = run(fake);
  assertEquals((await outcome).recipients, 2);
  assertEquals(sends.flat().map((m) => m.to).sort(), ["a", "b"]);
  assert(fake.filters.some((f) => f[0] === "push_devices" && f.includes("messages=true")), "the Messages switch is read");
});

Deno.test("a push carries ids, a number and the ciphertext, groups by conversation, and reads New message until the phone opens it", async () => {
  const { outcome, sends } = run(fakeClient({ recipients: [person(1)], devices: [{ profile: person(1), token: "a" }] }));
  await outcome;
  assertEquals(sends[0][0], {
    to: "a",
    body: FALLBACK_BODY,
    data: { kind: "message", conversationId: CONVERSATION, seq: 7, ciphertext: "aGVsbG8=" },
    sound: "default",
    mutableContent: true,
    threadId: CONVERSATION,
  });
});

Deno.test("a phone that was signed out gets New message and nothing it could open", async () => {
  const { outcome, sends } = run(
    fakeClient({ recipients: [person(1)], devices: [{ profile: person(1), token: "a", signedOut: true }] }),
  );
  await outcome;
  assertEquals(sends[0][0].body, FALLBACK_BODY);
  assertEquals(sends[0][0].data, { kind: "message", conversationId: CONVERSATION, seq: 7 });
});

Deno.test("a row too long for a push is left out of it", () => {
  const long = "A".repeat(CIPHERTEXT_MAX_BASE64 + 4);
  const notice = messageNotice({ id: MESSAGE, conversation_id: CONVERSATION, seq: 3, content_type: "application", notify: true, ciphertext: "" }, person(1), long);
  assertEquals(notice.data, { kind: "message", conversationId: CONVERSATION, seq: 3 });
});

Deno.test("a chat with many members is pushed in batches", async () => {
  const people = Array.from({ length: 1250 }, (_, i) => person(i + 1));
  const fake = fakeClient({
    recipients: people,
    devices: people.map((profile, i) => ({ profile, token: `t${String(i).padStart(5, "0")}` })),
    // A project's row cap below the page size still reaches everyone.
    maxRows: 500,
  });
  const { outcome, sends } = run(fake);
  assertEquals((await outcome).recipients, 1250);
  assertEquals(sends.length, 13);
  assert(sends.every((batch) => batch.length <= 100));
  assertEquals(new Set(sends.flat().map((m) => m.to)).size, 1250);
});

Deno.test("someone no push can reach is sent no email", async () => {
  const urls: string[] = [];
  const fetchFn = ((url: string) => {
    urls.push(url);
    return Promise.resolve(Response.json({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] }));
  }) as unknown as typeof fetch;
  // One person with no phone, and one whose phone no longer takes a push.
  const fake = fakeClient({ recipients: [person(1), person(2)], devices: [{ profile: person(2), token: "gone" }] });
  const pusher = createExpoPusher(fake.client as unknown as PushDevicesClient, { fetch: fetchFn });
  const outcome = await runMessagePush(fake.client as unknown as MessagePushesClient, { messageId: MESSAGE, orgId: ORG }, { pusher });
  await pusher.finish();
  assertEquals(outcome.recipients, 2);
  assertEquals(outcome.pushed.sent, 0);
  // Nothing but the row, the people and their phones is read or written, and nothing but Expo is called.
  assertEquals(new Set(fake.filters.map((f) => f[0])), new Set(["mls_messages", "push_devices"]));
  assert(urls.length > 0 && urls.every((url) => new URL(url).hostname === "exp.host"));
});

Deno.test("nothing the sender wrote, their name or a mention reaches the log", async () => {
  const fake = fakeClient({ recipients: [person(1)], devices: [{ profile: person(1), token: "a" }] });
  const lines = await logged(() => run(fake).outcome);
  const failing = fakeClient({ recipients: [person(1)] });
  failing.client.rpc = () => {
    throw new Error("boom");
  };
  lines.push(...await logged(() => run(failing).outcome));
  const text = JSON.stringify(lines);
  for (const held of ["aGVsbG8=", "68656c6c6f", "hello", FALLBACK_BODY]) assert(!text.includes(held), `the log holds ${held}`);
});
