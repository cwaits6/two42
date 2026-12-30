import { logWarn } from "@/log";

import { ReadError } from "../backend";
import { failed, has, ok, pagingClient, recordingClient, type Result, type Statement } from "../recordingClient";

import type { HiddenPerson } from "../hiddenPeople";
import { hiddenPerson } from "../testing/hiddenPeopleRpc";

import { createMessagesServer } from "./server";

const ORG = "0f000000-0000-4000-8000-000000000001";
const ME = "a0000000-0000-4000-8000-000000000001";
const DEVICE = "d0000000-0000-4000-8000-000000000001";
const CONVERSATION = "c0000000-0000-4000-8000-000000000001";
const GROUP_CHAT = "c0000000-0000-4000-8000-000000000002";
const TEAM_CHAT = "c0000000-0000-4000-8000-000000000003";
const GROUP = "90000000-0000-4000-8000-000000000001";
const TEAM = "70000000-0000-4000-8000-000000000001";
const OTHER = "b0000000-0000-4000-8000-000000000002";

function server(answer: (statement: Statement) => Result, hidden?: HiddenPerson[] | Result) {
  const { client, statements } = recordingClient(answer, hidden);
  return { server: createMessagesServer(client), statements };
}

beforeEach(() => jest.clearAllMocks());

describe("the Messages server calls", () => {
  it("reads the church's switch by the viewer's own org, and throws when it can't be read", async () => {
    const on = server(() => ok({ messages_enabled: true }));
    await expect(on.server.enabled(ORG)).resolves.toBe(true);
    expect(on.statements[0]).toMatchObject({ table: "organizations", columns: "messages_enabled" });
    expect(has(on.statements[0], "eq", "id", ORG)).toBe(true);
    expect(on.statements[0].filters.some(([method]) => method === "abortSignal")).toBe(true);

    await expect(server(() => ok({ messages_enabled: false })).server.enabled(ORG)).resolves.toBe(false);
    await expect(server(() => failed()).server.enabled(ORG)).rejects.toEqual(new ReadError("TESTREF1"));
    await expect(server(() => ok(null)).server.enabled(ORG)).rejects.toBeInstanceOf(ReadError);
  });

  it("tells the server only which phone was signed out and when, or that it is in use again", async () => {
    const { server: s, statements } = server(() => ok(null));
    await expect(s.setSignedOut(DEVICE, "2027-01-02T03:04:05.000Z")).resolves.toBe(true);
    await expect(s.setSignedOut(DEVICE, null)).resolves.toBe(true);
    expect(statements.map((x) => [x.table, x.values])).toEqual([
      ["device_set_signed_out", { _device_id: DEVICE, _locked_at: "2027-01-02T03:04:05.000Z" }],
      ["device_set_signed_out", { _device_id: DEVICE, _locked_at: null }],
    ]);
    await expect(server(() => failed("MS006")).server.setSignedOut(DEVICE, null)).resolves.toBe(false);
  });

  it("lists direct messages and chats with who started each, and each group's and team's chat with whose it is", async () => {
    const { server: s, statements } = server((statement) =>
      statement.table === "conversation_list"
        ? ok([
            { conversation_id: CONVERSATION, kind: "direct", group_id: null, team_id: null, epoch: 2, last_seq: 9 },
            { conversation_id: GROUP_CHAT, kind: "group", group_id: GROUP, team_id: null, epoch: 0, last_seq: 0 },
            { conversation_id: TEAM_CHAT, kind: "team", group_id: null, team_id: TEAM, epoch: 1, last_seq: 4 },
            { conversation_id: "c0000000-0000-4000-8000-000000000009", kind: "group", group_id: null, team_id: null, epoch: 0, last_seq: 0 },
            { conversation_id: "c0000000-0000-4000-8000-000000000008", kind: "broadcast", group_id: null, team_id: null, epoch: 0, last_seq: 0 },
          ])
        : ok([{ id: CONVERSATION, created_by: ME }]),
    );
    await expect(s.list(ORG)).resolves.toEqual([
      { id: CONVERSATION, kind: "direct", epoch: 2, lastSeq: 9, createdBy: ME, groupId: null, teamId: null },
      { id: GROUP_CHAT, kind: "group", epoch: 0, lastSeq: 0, createdBy: null, groupId: GROUP, teamId: null },
      { id: TEAM_CHAT, kind: "team", epoch: 1, lastSeq: 4, createdBy: null, groupId: null, teamId: TEAM },
    ]);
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

  it("names hidden people in a conversation, and reads no names when theirs can't be read", async () => {
    const found = await server(() => ok([]), [hiddenPerson("h1", "Ruth", "Fixtureton")]).server.profiles(ORG, ["h1", "gone"]);
    expect([...found!.values()]).toEqual([{ id: "h1", name: "Ruth Fixtureton", firstName: "Ruth", photo: "stored/h1.jpg", deleted: false }]);
    await expect(server(() => ok([]), failed()).server.profiles(ORG, ["h1"])).resolves.toBeNull();
  });

  it("offers hidden people with an account in last name order, never the viewer", async () => {
    const answer = (statement: Statement) => {
      if (statement.table === "group_members" && statement.columns === "group_id") return ok([{ group_id: "g1" }]);
      if (statement.table === "group_members") return ok([ME, "p2", "h1", "h2"].map((profile_id) => ({ profile_id })));
      return ok([{ id: "p2", first_name: "Ben", last_name: "Ortiz", preferred_name: null, suffix: null, avatar_url: null }]);
    };
    const hidden = [
      hiddenPerson(ME, "Me", "Aaa"),
      hiddenPerson("h1", "Ruth", "Fixtureton"),
      hiddenPerson("h2", "Rita", "Quill", { has_login: false }),
    ];
    const offered = await server(answer, hidden).server.messageable(ORG, ME);
    expect(offered?.map((p) => p.name)).toEqual(["Ruth Fixtureton", "Ben Ortiz"]);
    await expect(server(answer, failed()).server.messageable(ORG, ME)).resolves.toBeNull();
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

describe("a group's chat and a team's chat on the server", () => {
  const groupChat = { id: GROUP_CHAT, kind: "group" as const, groupId: GROUP, teamId: null };
  const teamChat = { id: TEAM_CHAT, kind: "team" as const, groupId: null, teamId: TEAM };

  it("reads a group chat's people from the group's members and a team chat's from the team's, in the viewer's org", async () => {
    const group = pagingClient(() => ok([{ profile_id: ME }, { profile_id: OTHER }]));
    await expect(createMessagesServer(group.client).people(ORG, groupChat)).resolves.toEqual([ME, OTHER]);
    expect(group.statements[0]).toMatchObject({ table: "group_members", columns: "profile_id" });
    expect(has(group.statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(group.statements[0], "eq", "group_id", GROUP)).toBe(true);

    const team = pagingClient(() => ok([{ profile_id: OTHER }]));
    await expect(createMessagesServer(team.client).people(ORG, teamChat)).resolves.toEqual([OTHER]);
    expect(team.statements[0]).toMatchObject({ table: "team_members" });
    expect(has(team.statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(team.statements[0], "eq", "team_id", TEAM)).toBe(true);

    await expect(server(() => failed()).server.people(ORG, groupChat)).resolves.toBeNull();
  });

  it("still asks conversation_people() for a direct message or a chat", async () => {
    const { server: s, statements } = server(() => ok([ME, OTHER]));
    await expect(s.people(ORG, { id: CONVERSATION, kind: "chat", groupId: null, teamId: null })).resolves.toEqual([ME, OTHER]);
    expect(statements[0]).toMatchObject({ table: "conversation_people", op: "rpc", values: { _conversation_id: CONVERSATION } });
  });

  it("reads the names a group's chat and a team's chat are titled with", async () => {
    const { server: s, statements } = server((statement) =>
      statement.table === "teams" ? ok([{ id: TEAM, name: "Hospitality", group_id: GROUP }]) : ok([{ id: GROUP, name: "Thursday Group" }]),
    );
    const found = await s.titles(ORG, [], [TEAM]);
    expect(found?.teams.get(TEAM)).toEqual({ name: "Hospitality", groupId: GROUP });
    expect(found?.groups.get(GROUP)).toBe("Thursday Group");
    for (const statement of statements) expect(has(statement, "eq", "org_id", ORG)).toBe(true);
    await expect(server(() => failed()).server.titles(ORG, [GROUP], [])).resolves.toBeNull();
  });

  it("confirms who leads a group by role and who leads a team by is_leader, and says nothing when the read fails", async () => {
    const group = server(() => ok([{ profile_id: ME }]));
    await expect(group.server.removers(ORG, groupChat, [ME, OTHER])).resolves.toEqual(new Set([ME]));
    expect(group.statements[0]).toMatchObject({ table: "group_members" });
    expect(has(group.statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(group.statements[0], "eq", "group_id", GROUP)).toBe(true);
    expect(has(group.statements[0], "eq", "role", "leader")).toBe(true);
    expect(has(group.statements[0], "in", "profile_id", [ME, OTHER])).toBe(true);

    const team = server(() => ok([]));
    await expect(team.server.removers(ORG, teamChat, [OTHER])).resolves.toEqual(new Set());
    expect(team.statements[0]).toMatchObject({ table: "team_members" });
    expect(has(team.statements[0], "eq", "team_id", TEAM)).toBe(true);
    expect(has(team.statements[0], "eq", "is_leader", true)).toBe(true);

    await expect(server(() => failed()).server.removers(ORG, groupChat, [ME])).resolves.toBeNull();
    // Nobody removes another person's message in a direct message or a chat, so nothing is read.
    const chat = server(() => ok([{ profile_id: ME }]));
    await expect(chat.server.removers(ORG, { id: CONVERSATION, kind: "chat", groupId: null, teamId: null }, [ME])).resolves.toEqual(new Set());
    expect(chat.statements).toHaveLength(0);
  });

  it("reads whether the person is still in the group or team, and neither yes nor no when it can't", async () => {
    await expect(server(() => ok([{ profile_id: ME }])).server.member(ORG, groupChat, ME)).resolves.toBe(true);
    await expect(server(() => ok([])).server.member(ORG, teamChat, ME)).resolves.toBe(false);
    await expect(server(() => failed()).server.member(ORG, groupChat, ME)).resolves.toBeNull();
  });

  it("makes the person's own row to mute a group's or team's chat they have none in yet", async () => {
    const { server: s, statements } = server((statement) => (statement.op === "update" ? ok([]) : ok(null)));
    await expect(s.setMuted(GROUP_CHAT, ME, true, true)).resolves.toBe(true);
    expect(statements[1]).toMatchObject({
      table: "conversation_members",
      op: "insert",
      values: { conversation_id: GROUP_CHAT, profile_id: ME, muted: true },
    });

    // Another phone made the row meanwhile: it is updated instead.
    let updates = 0;
    const raced = server((statement) =>
      statement.op === "insert" ? failed("23505") : (updates += 1) === 1 ? ok([]) : ok([{ conversation_id: GROUP_CHAT }]),
    );
    await expect(raced.server.setMuted(GROUP_CHAT, ME, true, true)).resolves.toBe(true);
    await expect(server((statement) => (statement.op === "insert" ? failed("42501") : ok([]))).server.setMuted(GROUP_CHAT, ME, true, true)).resolves.toBe(false);
  });
});

describe("the backup server calls", () => {
  const KEY_ID = "d0000000-0000-4000-8000-000000000001";

  const OLD_ID = "d0000000-0000-4000-8000-000000000002";

  const SEALED = { id: "cred_A-1", sealed: new Uint8Array([94, 161]) };

  it("reads which key and passkey open the stored backup, and never its ciphertext", async () => {
    const { server: s, statements } = server(() => ok({ key_id: KEY_ID, passkey_id: SEALED.id, passkey_sealed_key: "\\x5ea1" }));
    await expect(s.storedBackup(ORG, ME)).resolves.toEqual({ keyId: KEY_ID, passkey: SEALED });
    expect(statements[0]).toMatchObject({ table: "messages_backups", columns: "key_id, passkey_id, passkey_sealed_key" });
    expect(has(statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(statements[0], "eq", "profile_id", ME)).toBe(true);
    // A backup made by an earlier version, which only its key opens.
    await expect(server(() => ok({ key_id: KEY_ID, passkey_id: null, passkey_sealed_key: null })).server.storedBackup(ORG, ME)).resolves.toEqual({
      keyId: KEY_ID,
      passkey: null,
    });
    await expect(server(() => ok(null)).server.storedBackup(ORG, ME)).resolves.toBe("none");
    await expect(server(() => failed()).server.storedBackup(ORG, ME)).resolves.toBeNull();
  });

  it("stores the key sealed for a passkey in the same write as the backup, and clears it for a key alone", async () => {
    const values = { key_id: KEY_ID, ciphertext: "\\x01", passkey_id: SEALED.id, passkey_sealed_key: "\\x5ea1" };
    const both = server((st) => (st.op === "update" ? ok([]) : ok([{ updated_at: "now" }])));
    await expect(both.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), SEALED, [])).resolves.toBe("saved");
    expect(both.statements).toHaveLength(2);
    expect(both.statements[0]).toMatchObject({ op: "update", values });
    expect(both.statements[1]).toMatchObject({ op: "insert", values: { profile_id: ME, ...values } });
    const alone = server(() => ok([{ updated_at: "now" }]));
    await alone.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, []);
    expect(alone.statements[0]).toMatchObject({ values: { passkey_id: null, passkey_sealed_key: null } });
  });

  it("keeps the backup current only while it is sealed with this phone's key", async () => {
    const saved = server(() => ok([{ updated_at: "now" }]));
    await expect(saved.server.saveBackup(ORG, ME, KEY_ID, new Uint8Array([1, 255]))).resolves.toBe("saved");
    expect(saved.statements).toHaveLength(1);
    expect(saved.statements[0]).toMatchObject({ table: "messages_backups", op: "update", values: { ciphertext: "\\x01ff" } });
    expect(has(saved.statements[0], "eq", "org_id", ORG)).toBe(true);
    expect(has(saved.statements[0], "eq", "profile_id", ME)).toBe(true);
    expect(has(saved.statements[0], "eq", "key_id", KEY_ID)).toBe(true);

    // Another phone made a new key, or turned backup off: nothing is added in its place.
    const replaced = server(() => ok([]));
    await expect(replaced.server.saveBackup(ORG, ME, KEY_ID, new Uint8Array([1]))).resolves.toBe("replaced");
    expect(replaced.statements).toHaveLength(1);
    await expect(server(() => failed()).server.saveBackup(ORG, ME, KEY_ID, new Uint8Array([1]))).resolves.toBe("failed");
  });

  it("stores a backup with a new key only over the ones named, and adds one only when there is none", async () => {
    const updated = server(() => ok([{ updated_at: "now" }]));
    await expect(updated.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1, 255]), null, [OLD_ID])).resolves.toBe("saved");
    expect(updated.statements).toHaveLength(1);
    expect(updated.statements[0]).toMatchObject({ table: "messages_backups", op: "update", values: { key_id: KEY_ID, ciphertext: "\\x01ff" } });
    expect(has(updated.statements[0], "eq", "org_id", ORG)).toBe(true);
    // Its own id too, for a write tried again that had arrived.
    expect(has(updated.statements[0], "in", "key_id", [OLD_ID, KEY_ID])).toBe(true);

    const added = server((st) => (st.op === "update" ? ok([]) : ok([{ updated_at: "now" }])));
    await expect(added.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("saved");
    expect(added.statements[1]).toMatchObject({ op: "insert", values: { profile_id: ME, key_id: KEY_ID, ciphertext: "\\x01" } });

    // Another backup is there: the update passed it by, and the insert finds its row.
    const taken = server((st) => (st.op === "update" ? ok([]) : failed("23505")));
    await expect(taken.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("changed");
    expect(logWarn).not.toHaveBeenCalled();

    const refused = server((st) => (st.op === "update" ? ok([]) : ok([])));
    await expect(refused.server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("refused");
    await expect(server(() => failed()).server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("refused");
    // No answer: the write may have been stored.
    await expect(server(() => failed("")).server.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("unknown");
    for (const statement of updated.statements) expect(statement.filters.some(([method]) => method === "abortSignal")).toBe(true);
  });

  it.each(["update", "insert"])("counts a backup's %s that throws as no answer, and logs a fixed code only", async (op) => {
    const { server: s } = server((statement) => {
      if (statement.op === op) throw new TypeError("Network request failed");
      return ok([]);
    });
    await expect(s.replaceBackup(ORG, ME, KEY_ID, new Uint8Array([1]), null, [])).resolves.toBe("unknown");
    expect(jest.mocked(logWarn).mock.calls).toEqual([["Backup not saved", { code: "no_answer" }, { route: "/g/[groupId]/messages", step: "messages_backups" }]]);
  });

  it("puts the sealed key back only beside the backup this phone's key opens", async () => {
    const saved = server(() => ok([{ updated_at: "now" }]));
    await expect(saved.server.savePasskey(ORG, ME, KEY_ID, SEALED)).resolves.toBe(true);
    expect(saved.statements[0]).toMatchObject({ table: "messages_backups", op: "update", values: { passkey_id: SEALED.id, passkey_sealed_key: "\\x5ea1" } });
    for (const [column, value] of [["org_id", ORG], ["profile_id", ME], ["key_id", KEY_ID]]) expect(has(saved.statements[0], "eq", column, value)).toBe(true);
    await expect(server(() => ok([])).server.savePasskey(ORG, ME, KEY_ID, SEALED)).resolves.toBe(false);
    await expect(server(() => failed()).server.savePasskey(ORG, ME, KEY_ID, SEALED)).resolves.toBe(false);
  });

  it("fetches through the counted function, and reads a wait and an empty answer", async () => {
    const { server: s, statements } = server(() => ok([{ ciphertext: "\\x0a0b", key_id: KEY_ID, wait_until: null }]));
    await expect(s.fetchBackup()).resolves.toEqual({ sealed: new Uint8Array([10, 11]), keyId: KEY_ID });
    expect(statements[0]).toMatchObject({ table: "messages_backup_fetch", op: "rpc" });
    await expect(server(() => ok([{ ciphertext: null, wait_until: "2026-12-18T13:00:00Z" }])).server.fetchBackup()).resolves.toEqual({
      waitUntil: "2026-12-18T13:00:00Z",
    });
    await expect(server(() => ok([])).server.fetchBackup()).resolves.toBe("none");
    await expect(server(() => failed()).server.fetchBackup()).resolves.toBeNull();
  });

  it("deletes only the person's own row in their org, and only under the key ids given", async () => {
    const { server: s, statements } = server(() => ok([{ updated_at: "2026-12-29T12:00:00Z" }]));
    await expect(s.deleteBackup(ORG, ME, [KEY_ID])).resolves.toBe("gone");
    expect(has(statements[0], "in", "key_id", [KEY_ID])).toBe(true);
    expect(statements[0]).toMatchObject({ table: "messages_backups", op: "delete" });
    expect(has(statements[0], "eq", "profile_id", ME)).toBe(true);
    expect(has(statements[0], "eq", "org_id", ORG)).toBe(true);
  });

  it("tells a backup already gone from one another phone stored, when it deleted nothing", async () => {
    const after = (read: () => unknown) => server((statement) => (statement.op === "delete" ? ok([]) : read()) as ReturnType<typeof ok>).server;
    await expect(after(() => ok(null)).deleteBackup(ORG, ME, [KEY_ID])).resolves.toBe("gone");
    await expect(after(() => ok({ key_id: ORG, passkey_id: null, passkey_sealed_key: null })).deleteBackup(ORG, ME, [KEY_ID])).resolves.toBe("another");
    await expect(after(() => failed()).deleteBackup(ORG, ME, [KEY_ID])).resolves.toBeNull();
    await expect(server(() => failed()).server.deleteBackup(ORG, ME, [KEY_ID])).resolves.toBeNull();
  });
});

describe("an event's chat on the server", () => {
  const EVENT_CHAT = "c0000000-0000-4000-8000-000000000004";
  const EVENT = "e0000000-0000-4000-8000-000000000001";
  const CLOSES = "2026-12-23T12:00:00+00:00";
  const eventChat = { id: EVENT_CHAT, kind: "event" as const, groupId: null, teamId: null };
  const listed = (events: Result) =>
    server((statement) =>
      statement.table === "conversation_list"
        ? ok([
            { conversation_id: GROUP_CHAT, kind: "group", group_id: GROUP, team_id: null, epoch: 0, last_seq: 0 },
            { conversation_id: EVENT_CHAT, kind: "event", group_id: null, team_id: null, epoch: 1, last_seq: 2 },
            { conversation_id: "c0000000-0000-4000-8000-000000000008", kind: "a kind this app doesn't know", group_id: null, team_id: null, epoch: 0, last_seq: 0 },
          ])
        : statement.table === "event_chats"
          ? events
          : ok([]),
    );

  it("is listed with its event, its group's name and when it closes, and a kind the app doesn't know is dropped", async () => {
    const { server: s } = listed(ok([{ conversation_id: EVENT_CHAT, event_id: EVENT, group_id: GROUP, event_title: "Supper", group_name: "Thursday Group", closes_at: CLOSES, since_seq: 4 }]));
    const rows = await s.list(ORG);
    expect(rows?.map((r) => r.id)).toEqual([GROUP_CHAT, EVENT_CHAT]);
    expect(rows?.[1]).toMatchObject({ kind: "event", event: { id: EVENT, title: "Supper", group: "Thursday Group", closesAt: CLOSES, since: 4 } });
    await expect(s.chatEvent(EVENT_CHAT)).resolves.toMatchObject({ id: EVENT, since: 4 });
    await expect(s.chatEvent(GROUP_CHAT)).resolves.toBeNull();
    await expect(server(() => failed()).server.chatEvent(EVENT_CHAT)).resolves.toBeNull();
  });

  it("is still listed, with the others, when the events can't be read", async () => {
    const rows = await listed(failed()).server.list(ORG);
    expect(rows?.map((r) => r.id)).toEqual([GROUP_CHAT, EVENT_CHAT]);
    expect(rows?.[1].event).toBeNull();
  });

  it("asks the server who hosts, and reads no answer as unknown", async () => {
    const hosts = server(() => ok([OTHER]));
    await expect(hosts.server.removers(ORG, eventChat, [ME, OTHER])).resolves.toEqual(new Set([OTHER]));
    expect(hosts.statements[0]).toMatchObject({ table: "event_chat_hosts", op: "rpc", values: { _conversation_id: EVENT_CHAT, _profile_ids: [ME, OTHER] } });
    await expect(server(() => failed()).server.removers(ORG, eventChat, [ME])).resolves.toBeNull();
  });

  it("asks whether the person still belongs in it, and reads no answer as unknown", async () => {
    const mine = server(() => ok(false));
    await expect(mine.server.member(ORG, eventChat, ME)).resolves.toBe(false);
    expect(mine.statements[0]).toMatchObject({ table: "event_chat_mine", op: "rpc", values: { _conversation_id: EVENT_CHAT } });
    await expect(server(() => ok(true)).server.member(ORG, eventChat, ME)).resolves.toBe(true);
    await expect(server(() => failed()).server.member(ORG, eventChat, ME)).resolves.toBeNull();
  });

  it("reads its people from conversation_people()", async () => {
    const people = server(() => ok([ME, OTHER]));
    await expect(people.server.people(ORG, eventChat)).resolves.toEqual([ME, OTHER]);
    expect(people.statements[0]).toMatchObject({ table: "conversation_people", op: "rpc" });
  });
});
