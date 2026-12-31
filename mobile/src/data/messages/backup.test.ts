import {
  backupPlaintext,
  backupPrompt,
  heldKeyIdBytes,
  keyGroups,
  mergeConversation,
  newMessagesKey,
  NO_BACKUP_RECORD,
  parseBackupRecord,
  parseHeldKeyId,
  readKey,
  REMIND_AFTER_MS,
  restoredConversations,
  savedKey,
} from "./backup";
import { emptyConversation, type StoredMessage } from "./store";

const ID = "c0000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-18T12:00:00Z");

function message(id: string, seq: number | null, more: Partial<StoredMessage> = {}): StoredMessage {
  return {
    id,
    sender: "a0000000-0000-4000-8000-000000000001",
    text: `text ${id}`,
    mentions: [],
    at: NOW.toISOString(),
    seq,
    edited: false,
    deleted: false,
    status: seq === null ? "failed" : "sent",
    reactions: {},
    ...more,
  };
}

describe("the Messages key", () => {
  it("is 24 characters, 120 random bits, in six groups of four", () => {
    const key = newMessagesKey(new Uint8Array(15).fill(255));
    expect(key).toBe("ZZZZZZZZZZZZZZZZZZZZZZZZ");
    expect(newMessagesKey(new Uint8Array(32))).toBe("000000000000000000000000");
    expect(keyGroups(key)).toHaveLength(6);
    expect(savedKey("ABCDEFGHJKMNPQRSTVWXYZ23")).toBe("ABCD-EFGH-JKMN-PQRS-TVWX-YZ23");
    expect(() => newMessagesKey(new Uint8Array(14))).toThrow();
  });

  it("uses every one of the 32 characters", () => {
    const seen = new Set<string>();
    for (let n = 0; n < 64; n += 1) for (const c of newMessagesKey(new Uint8Array(15).map((_, i) => (n * 37 + i * 101) & 255))) seen.add(c);
    expect(seen.size).toBe(32);
    expect([...seen].some((c) => "ILOU".includes(c))).toBe(false);
  });

  it("is read back with spaces, dashes, lower case and look-alike letters forgiven", () => {
    expect(readKey("abcd efgh jkmn pqrs tvwx yz23")).toBe("ABCDEFGHJKMNPQRSTVWXYZ23");
    expect(readKey("ABCD-EFGH-JKMN-PQRS-TVWX-YZ23")).toBe("ABCDEFGHJKMNPQRSTVWXYZ23");
    expect(readKey("OOOO IIII LLLL 0000 1111 2222")).toBe("000011111111000011112222");
    expect(readKey("too short")).toBeNull();
    expect(readKey("ABCD-EFGH-JKMN-PQRS-TVWX-YZ2U")).toBeNull();
  });
});

describe("what the phone keeps beside the key", () => {
  const keyId = "d0000000-0000-4000-8000-000000000001";

  it("carries the key sealed for each passkey", () => {
    const passkeys = [
      { id: "cred_A-1", sealed: new Uint8Array([0, 94, 255]) },
      { id: "cred_B-2", sealed: new Uint8Array([7]), unproven: true },
    ];
    const held = { keyId, confirmed: false, passkeys, replaces: [keyId], unseen: true };
    expect(parseHeldKeyId(heldKeyIdBytes(held))).toEqual(held);
  });

  it("reads what an earlier version kept", () => {
    expect(parseHeldKeyId(new TextEncoder().encode(JSON.stringify({ keyId, confirmed: true })))).toEqual({ keyId, confirmed: true });
    const one = (more: object) => parseHeldKeyId(new TextEncoder().encode(JSON.stringify({ keyId, confirmed: true, passkey: { id: "cred_A-1", sealed: "\\x005eff" }, ...more })));
    const passkey = { id: "cred_A-1", sealed: new Uint8Array([0, 94, 255]) };
    expect(one({})).toEqual({ keyId, confirmed: true, passkeys: [passkey] });
    expect(one({ unproven: true })).toEqual({ keyId, confirmed: true, passkeys: [{ ...passkey, unproven: true }] });
  });
});

describe("what Messages shows first", () => {
  it("offers to restore while a backup is stored and this phone hasn't decided", () => {
    expect(backupPrompt(NO_BACKUP_RECORD, "passkey", NOW)).toBe("restore");
    expect(backupPrompt(NO_BACKUP_RECORD, "key", NOW)).toBe("restoreKey");
    expect(backupPrompt({ ...NO_BACKUP_RECORD, decided: true }, "passkey", NOW)).toBe("offer");
  });

  it("offers nothing while it can't tell whether a backup is stored", () => {
    expect(backupPrompt(NO_BACKUP_RECORD, null, NOW)).toBe("unknown");
  });

  it("offers once, reminds once a week later, then leaves it to Settings", () => {
    expect(backupPrompt(NO_BACKUP_RECORD, "none", NOW)).toBe("offer");
    const offered = { ...NO_BACKUP_RECORD, offeredAt: NOW.toISOString() };
    expect(backupPrompt(offered, "none", new Date(NOW.getTime() + REMIND_AFTER_MS - 1))).toBe("none");
    expect(backupPrompt(offered, "none", new Date(NOW.getTime() + REMIND_AFTER_MS))).toBe("remind");
    expect(backupPrompt({ ...offered, remindedAt: NOW.toISOString() }, "none", new Date(NOW.getTime() + 10 * REMIND_AFTER_MS))).toBe("none");
  });

  it("shows nothing while backup is on", () => {
    expect(backupPrompt({ ...NO_BACKUP_RECORD, on: true }, "passkey", NOW)).toBe("none");
  });

  it("reads a damaged record as a new one", () => {
    expect(parseBackupRecord("{")).toEqual(NO_BACKUP_RECORD);
    expect(parseBackupRecord(null)).toEqual(NO_BACKUP_RECORD);
  });
});

describe("what a backup holds", () => {
  it("is the opened history and none of the group's state", () => {
    const file = emptyConversation("chat", NOW.toISOString());
    file.messages = [message("m1", 1, { reactions: { "👍": ["b"] } }), message("m2", 2, { unconfirmed: true }), message("m3", null)];
    file.group = { groupId: "\\x01", epoch: 4, staged: false, unanswered: null };
    file.name = "Meal train";
    file.cursor = 9;
    file.serverEpoch = 4;
    file.devices = { d: { p: "a" } };
    const [restored] = restoredConversations(backupPlaintext([{ id: ID, file }]), NOW.toISOString())!;
    expect(restored.id).toBe(ID);
    expect(restored.file.messages.map((m) => m.id)).toEqual(["m1"]);
    expect(restored.file.messages[0].reactions).toEqual({ "👍": ["b"] });
    expect(restored.file).toMatchObject({ kind: "chat", name: "Meal train", cursor: 9, serverEpoch: 4, devices: {} });
    expect(restored.file.group).toEqual({ groupId: null, epoch: 0, staged: false, unanswered: null });
  });

  it("keeps the group a group's chat belongs to", () => {
    const file = { ...emptyConversation("group", NOW.toISOString()), of: "22222222-2222-4222-8222-222222222222" };
    const [restored] = restoredConversations(backupPlaintext([{ id: ID, file }]), NOW.toISOString())!;
    expect(restored.file.of).toBe(file.of);
  });

  it("is refused when it isn't a backup", () => {
    expect(restoredConversations(new TextEncoder().encode("nope"), NOW.toISOString())).toBeNull();
    expect(restoredConversations(new TextEncoder().encode('{"v":2,"conversations":[]}'), NOW.toISOString())).toBeNull();
    expect(restoredConversations(new TextEncoder().encode("null"), NOW.toISOString())).toBeNull();
  });

  it("is laid into a conversation this phone already holds, in the server's order", () => {
    const local = emptyConversation("direct", NOW.toISOString());
    local.messages = [message("m3", 3), message("m9", null)];
    local.group = { groupId: "\\x02", epoch: 1, staged: false, unanswered: null };
    const backed = emptyConversation("direct", "2026-01-01T00:00:00Z");
    backed.messages = [message("m1", 1), message("m3", 3)];
    backed.readSeq = 3;
    const merged = mergeConversation(local, backed);
    expect(merged.messages.map((m) => m.id)).toEqual(["m1", "m3", "m9"]);
    expect(merged.group.groupId).toBe("\\x02");
    expect(merged.readSeq).toBe(3);
    expect(merged.firstSeenAt).toBe("2026-01-01T00:00:00Z");
  });

  it("keeps a message a church admin removed blank when the backup brings it back", () => {
    const local = emptyConversation("group", NOW.toISOString());
    local.removed = ["m1"];
    const backed = emptyConversation("group", NOW.toISOString());
    backed.messages = [message("m1", 1)];
    const merged = mergeConversation(local, backed);
    expect(merged.messages[0]).toMatchObject({ id: "m1", removedByChurch: true });
    expect(merged.messages[0].text).toBe("");
    expect(local.removed).toEqual(["m1"]);
  });
});
