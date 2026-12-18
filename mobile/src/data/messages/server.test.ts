import { logWarn } from "@/log";

import { failed, has, ok, pagingClient, recordingClient, type Result, type Statement } from "../recordingClient";

import { createMessagesServer } from "./server";

const ORG = "0f000000-0000-4000-8000-000000000001";
const ME = "a0000000-0000-4000-8000-000000000001";
const DEVICE = "d0000000-0000-4000-8000-000000000001";
const CONVERSATION = "c0000000-0000-4000-8000-000000000001";

function server(answer: (statement: Statement) => Result) {
  const { client, statements } = recordingClient(answer);
  return { server: createMessagesServer(client), statements };
}

beforeEach(() => jest.clearAllMocks());

describe("the Messages server calls", () => {
  it("reads the church's switch by the viewer's own org, and reads off when it can't be read", async () => {
    const on = server(() => ok({ messages_enabled: true }));
    await expect(on.server.enabled(ORG)).resolves.toBe(true);
    expect(on.statements[0]).toMatchObject({ table: "organizations", columns: "messages_enabled" });
    expect(has(on.statements[0], "eq", "id", ORG)).toBe(true);

    await expect(server(() => ok({ messages_enabled: false })).server.enabled(ORG)).resolves.toBe(false);
    await expect(server(() => failed()).server.enabled(ORG)).resolves.toBe(false);
  });

  it("lists direct messages and chats, with who started each, and leaves group and team chats out", async () => {
    const { server: s, statements } = server((statement) =>
      statement.table === "conversation_list"
        ? ok([
            { conversation_id: CONVERSATION, kind: "direct", epoch: 2, last_seq: 9 },
            { conversation_id: "c0000000-0000-4000-8000-000000000002", kind: "group", epoch: 0, last_seq: 0 },
          ])
        : ok([{ id: CONVERSATION, created_by: ME }]),
    );
    await expect(s.list(ORG)).resolves.toEqual([{ id: CONVERSATION, kind: "direct", epoch: 2, lastSeq: 9, createdBy: ME }]);
    const made = statements.find((x) => x.table === "conversations")!;
    expect(has(made, "eq", "org_id", ORG)).toBe(true);
  });

  it("sends ciphertext as a bytea under the client's id, and nothing readable", async () => {
    const { server: s, statements } = server(() => ok(12));
    await expect(s.send(CONVERSATION, DEVICE, 3, new Uint8Array([1, 2, 255]), ME)).resolves.toEqual({ ok: true, seq: 12 });
    expect(statements[0]).toMatchObject({
      table: "mls_message_send",
      op: "rpc",
      values: {
        _conversation_id: CONVERSATION,
        _device_id: DEVICE,
        _content_type: "application",
        _epoch: 3,
        _ciphertext: "\\x0102ff",
        _id: ME,
      },
    });
  });

  it("asks for a push only for a row that should notify, through the form that takes the mark", async () => {
    const { server: s, statements } = server(() => ok(13));
    await s.send(CONVERSATION, DEVICE, 3, new Uint8Array([1]), ME, true);
    expect(statements[0].values).toMatchObject({ _id: ME, _notify: true });
    await s.send(CONVERSATION, DEVICE, 3, new Uint8Array([1]), ME, false);
    expect(statements[1].values).not.toHaveProperty("_notify");
  });

  it("reads and saves the member's own mute of a conversation", async () => {
    const read = server(() => ok({ muted: true }));
    await expect(read.server.muted(CONVERSATION, ME)).resolves.toBe(true);
    expect(read.statements[0]).toMatchObject({ table: "conversation_members" });
    await expect(server(() => failed("42501")).server.muted(CONVERSATION, ME)).resolves.toBeNull();
    await expect(server(() => ok([{ conversation_id: CONVERSATION }])).server.setMuted(CONVERSATION, ME, true)).resolves.toBe(true);
    await expect(server(() => ok([])).server.setMuted(CONVERSATION, ME, true)).resolves.toBe(false);
  });

  it("reads who each device in a conversation is registered to, and nothing on a failure", async () => {
    const { client, statements } = pagingClient(() =>
      ok([
        { device_id: DEVICE, profile_id: ME },
        { device_id: null, profile_id: ME },
      ]),
    );
    await expect(createMessagesServer(client).conversationDevices(CONVERSATION)).resolves.toEqual(new Map([[DEVICE, ME]]));
    expect(statements[0]).toMatchObject({ table: "conversation_devices", op: "rpc", values: { _conversation_id: CONVERSATION } });
    await expect(server(() => failed()).server.conversationDevices(CONVERSATION)).resolves.toBeNull();
  });

  it("reads every page of a conversation's devices, and nothing when a later page fails", async () => {
    const devices = Array.from({ length: 2500 }, (_, n) => ({
      device_id: `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
      profile_id: ME,
    }));
    const { client, statements } = pagingClient(() => ok(devices));
    const found = await createMessagesServer(client).conversationDevices(CONVERSATION);
    expect(found?.size).toBe(2500);
    expect(statements.length).toBeGreaterThan(1);
    for (const statement of statements) expect(has(statement, "order", "device_id")).toBe(true);

    let pages = 0;
    const cut = pagingClient(() => (++pages === 1 ? ok(devices) : failed()));
    await expect(createMessagesServer(cut.client).conversationDevices(CONVERSATION)).resolves.toBeNull();
  });

  it("reads the messages a church admin removed, by conversation, scoped to the viewer's org", async () => {
    const other = "c0000000-0000-4000-8000-000000000002";
    const { client, statements } = pagingClient(() =>
      ok([
        { conversation_id: CONVERSATION, message_id: "m1" },
        { conversation_id: other, message_id: "m2" },
        { conversation_id: CONVERSATION, message_id: "m3" },
      ]),
    );
    const s = createMessagesServer(client);
    await expect(s.removals(ORG, [CONVERSATION, other])).resolves.toEqual(
      new Map([
        [CONVERSATION, ["m1", "m3"]],
        [other, ["m2"]],
      ]),
    );
    expect(statements[0]).toMatchObject({ table: "message_removals", columns: "conversation_id, message_id" });
    for (const statement of statements) {
      expect(has(statement, "eq", "org_id", ORG)).toBe(true);
      expect(has(statement, "in", "conversation_id", [CONVERSATION, other])).toBe(true);
      expect(has(statement, "order", "message_id")).toBe(true);
    }
    const asked = statements.length;
    await expect(s.removals(ORG, [])).resolves.toEqual(new Map());
    expect(statements).toHaveLength(asked);
  });

  it("says it couldn't read the removed messages, so nothing is taken as not removed", async () => {
    await expect(server(() => failed()).server.removals(ORG, [CONVERSATION])).resolves.toBeNull();
    expect((logWarn as jest.Mock).mock.calls[0][2]).toEqual({ route: "/g/[groupId]/messages", step: "message_removals" });
  });

  it("finds which conversations have queued changes in one read, scoped to the viewer's org", async () => {
    const other = "c0000000-0000-4000-8000-000000000002";
    const { server: s, statements } = server(() => ok([{ conversation_id: CONVERSATION }, { conversation_id: CONVERSATION }]));
    await expect(s.pendingIn(ORG, [CONVERSATION, other])).resolves.toEqual(new Set([CONVERSATION]));
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({ table: "conversation_pending_changes" });
    expect(has(statements[0], "eq", "org_id", ORG)).toBe(true);
    await expect(s.pendingIn(ORG, [])).resolves.toEqual(new Set());
    expect(statements).toHaveLength(1);
    await expect(server(() => failed()).server.pendingIn(ORG, [CONVERSATION])).resolves.toBeNull();
    // A full page may have left some out, so the caller treats it as unknown.
    const full = Array.from({ length: 500 }, () => ({ conversation_id: CONVERSATION }));
    await expect(server(() => ok(full)).server.pendingIn(ORG, [CONVERSATION])).resolves.toBeNull();
  });

  it("tells a conversation that moved on from a refusal and from no answer", async () => {
    const answer = (code: string) => server(() => failed(code)).server.send(CONVERSATION, DEVICE, 3, new Uint8Array([1]), null);
    await expect(answer("MS008")).resolves.toEqual({ ok: false, why: "epoch" });
    await expect(answer("MS003")).resolves.toEqual({ ok: false, why: "refused" });
    await expect(answer("MS004")).resolves.toEqual({ ok: false, why: "invalid" });
    await expect(answer("MS005")).resolves.toEqual({ ok: false, why: "invalid" });
    await expect(answer("")).resolves.toEqual({ ok: false, why: "failed" });
    await expect(answer("MS002")).resolves.toEqual({ ok: false, why: "failed" });
  });

  it.each([
    ["a send the server never answers, so the message reads Not sent", (s: ReturnType<typeof createMessagesServer>) =>
      s.send(CONVERSATION, DEVICE, 3, new Uint8Array([1]), ME)],
    ["a commit the server never answers, so the conversation's queue moves on", (s: ReturnType<typeof createMessagesServer>) =>
      s.commit(CONVERSATION, DEVICE, 3, new Uint8Array([9]), [], null, [])],
  ])("gives up on %s", async (_what, call) => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const client = {
        rpc: () => ({
          abortSignal(given: AbortSignal) {
            signal = given;
            return new Promise((resolve) =>
              given.addEventListener("abort", () => resolve({ data: null, error: { code: "", message: "AbortError" } })),
            );
          },
        }),
      } as unknown as Parameters<typeof createMessagesServer>[0];
      const answered = call(createMessagesServer(client));
      await jest.advanceTimersByTimeAsync(14_999);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(answered).resolves.toEqual({ ok: false, why: "failed" });
    } finally {
      jest.useRealTimers();
    }
  });

  it("gives up on a registration the server never answers, so a sign-out waiting on setup goes on", async () => {
    jest.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const client = {
        rpc: () => ({
          abortSignal(given: AbortSignal) {
            signal = given;
            return new Promise((resolve) =>
              given.addEventListener("abort", () => resolve({ data: null, error: { code: "", message: "AbortError" } })),
            );
          },
        }),
      } as unknown as Parameters<typeof createMessagesServer>[0];
      const answered = createMessagesServer(client).registerDevice(DEVICE, new Uint8Array([1]));
      await jest.advanceTimersByTimeAsync(14_999);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(answered).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it("stores a commit with one welcome row for each device it adds", async () => {
    const { server: s, statements } = server(() => ok(4));
    await s.commit(CONVERSATION, DEVICE, 0, new Uint8Array([9]), ["d1", "d2"], new Uint8Array([7]), ["p1"]);
    expect(statements[0].values).toEqual({
      _conversation_id: CONVERSATION,
      _device_id: DEVICE,
      _epoch: 0,
      _commit: "\\x09",
      _welcome_device_ids: ["d1", "d2"],
      _welcomes: ["\\x07", "\\x07"],
      _settles: ["p1"],
    });
  });

  it("reads rows as bytes, and drops one it can't read", async () => {
    const { server: s } = server(() =>
      ok([
        { id: "r1", seq: 1, sender_device_id: DEVICE, content_type: "commit", epoch: 0, ciphertext: "\\x0a0b", created_at: "2026-12-16T12:00:00Z" },
        { id: "r2", seq: 2, sender_device_id: DEVICE, content_type: "application", epoch: 1, ciphertext: "not hex", created_at: "2026-12-16T12:00:01Z" },
      ]),
    );
    await expect(s.fetch(CONVERSATION, DEVICE, 0, 25)).resolves.toEqual([
      { id: "r1", seq: 1, senderDeviceId: DEVICE, type: "commit", epoch: 0, bytes: new Uint8Array([10, 11]), at: "2026-12-16T12:00:00Z" },
    ]);
    await expect(server(() => failed()).server.fetch(CONVERSATION, DEVICE, 0, 25)).resolves.toBeNull();
  });

  it("reads pending changes and names inside the viewer's org", async () => {
    const pending = server(() => ok([{ id: "p1", change: "add", profile_id: ME, device_id: null }]));
    await expect(pending.server.pendingChanges(ORG, CONVERSATION)).resolves.toEqual([{ id: "p1", change: "add", profileId: ME, deviceId: null }]);
    expect(has(pending.statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(pending.statements[0], "eq", "conversation_id", CONVERSATION)).toBe(true);

    const names = server(() => ok([{ id: ME, first_name: "Annabel", last_name: "Lee", preferred_name: "Ann", suffix: null, avatar_url: null }]));
    const found = await names.server.profiles(ORG, [ME]);
    expect(found?.get(ME)).toEqual({ id: ME, name: "Ann Lee", firstName: "Ann", photo: null, deleted: false });
    expect(names.statements[0].table).toBe("profiles_directory");
    expect(names.statements[0].columns).not.toContain("email");
    expect(has(names.statements[0], "eq", "org_id", ORG)).toBe(true);
  });

  it("offers people with an account who share a group with the viewer", async () => {
    const { server: s, statements } = server((statement) => {
      if (statement.table === "group_members" && statement.columns === "group_id") return ok([{ group_id: "g1" }]);
      if (statement.table === "group_members") return ok([{ profile_id: ME }, { profile_id: "p2" }, { profile_id: "p2" }]);
      return ok([{ id: "p2", first_name: "Ben", last_name: "Ortiz", preferred_name: null, suffix: null, avatar_url: "photo" }]);
    });
    await expect(s.messageable(ORG, ME)).resolves.toEqual([{ id: "p2", name: "Ben Ortiz", firstName: "Ben", photo: "photo", deleted: false }]);
    const people = statements[2];
    expect(has(people, "in", "id", ["p2"])).toBe(true);
    expect(has(people, "eq", "has_login", true)).toBe(true);
    for (const statement of statements) expect(has(statement, "eq", "org_id", ORG)).toBe(true);
  });

  it("logs a failure with its code and a fixed step, and nothing sent", async () => {
    await server(() => failed("MS003")).server.send(CONVERSATION, DEVICE, 3, new TextEncoder().encode("secret"), null);
    const [what, error, context] = (logWarn as jest.Mock).mock.calls[0];
    expect(what).toBe("Message not stored");
    expect(context).toEqual({ route: "/g/[groupId]/messages", step: "mls_message_send" });
    expect(JSON.stringify([what, context])).not.toContain("secret");
    expect(error).toMatchObject({ code: "MS003" });
  });
});
