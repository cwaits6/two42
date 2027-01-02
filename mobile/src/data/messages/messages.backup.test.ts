import type { Viewer } from "@/data/types";
import { logError, logWarn } from "@/log";

import { backupKeyIdName, backupKeyName, BACKUP_RECORD_FILE, heldKeyIdBytes, KEY_LENGTH, parseHeldKeyId, savedKey } from "./backup";
import { BACKUP_AFTER_MS } from "./index";
import type { Passkeys } from "./passkey";
import { fakePasskeys } from "./testPasskeys";
import { fakeChurch, phone, settled } from "./testWorld";
import type { MessagesBackend } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const NOT_BACKED_UP = { ok: false, why: "failed", message: "Couldn’t back up your messages. Try again." };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode("JFIF"), 0xff, 0xd9]);
const text = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

beforeEach(() => jest.clearAllMocks());

/** Ann and Ben talking, with a reply, a reaction and a photo; Ann's phone backs up. */
async function talking(passkeys: Passkeys | null = null) {
  const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" } });
  const ann = phone(c, ANN, 1);
  ann.passkeys.value = passkeys;
  const ben = phone(c, BEN, 2);
  const a = ann.start();
  const b = ben.start();
  await a.setUpMessages(ann.viewer);
  await b.setUpMessages(ben.viewer);
  const started = await a.startDirect(ann.viewer, BEN);
  if (!started.ok) throw new Error("not started");
  const id = started.conversationId;
  const annSide = await a.openConversation(ann.viewer, id);
  annSide.send("Hello Ben", []);
  await settled();
  const benSide = await b.openConversation(ben.viewer, id);
  await settled();
  a.watchMessages(ann.viewer, () => undefined);
  b.watchMessages(ben.viewer, () => undefined);
  await settled();
  const hello = benSide.get().messages[0];
  benSide.send("Hi Ann", [], { replyTo: hello.id });
  await settled();
  await benSide.react(hello.id, "👍");
  ann.disk.outside.set("file:///picked.jpg", JPEG);
  annSide.send("Dinner", [], { photos: [{ uri: "file:///picked.jpg", w: 2048, h: 1536 }] });
  await settled();
  return { c, ann, ben, a, b, id, annSide, benSide };
}

/** The key `m`'s phone shows its person. */
async function keyOn(m: ReturnType<ReturnType<typeof phone>["start"]>, viewer: Viewer): Promise<string> {
  const held = await m.backupKey(viewer);
  if (!held.ok) throw new Error(`no key: ${held.why}`);
  return held.key;
}

/** Turns backup on over the older one stored, as the person does after Start fresh and saying so once more. */
async function replaceOlder(m: ReturnType<ReturnType<typeof phone>["start"]>, viewer: Viewer, how: "passkey" | "key") {
  await m.startFresh(viewer);
  const asked = await m.turnOnBackup(viewer, how);
  if (asked.ok || asked.why !== "stored") throw new Error("not asked");
  return m.turnOnBackup(viewer, how, asked.stored.keyId);
}

/** Whether `key` opens Ann's stored backup, tried on a phone that has never had it. */
async function opens(c: ReturnType<typeof fakeChurch>, key: string, seed: number) {
  const later = phone(c, ANN, seed);
  const l = later.start();
  await l.setUpMessages(later.viewer);
  return l.restoreBackup(later.viewer, key);
}

describe("backing up", () => {
  it("offers once, then reminds once a week after Not now, then only Settings", async () => {
    const { ann, a } = await talking();
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("offer");
    await a.dismissBackupOffer(ann.viewer);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    ann.clock.now = new Date(ann.clock.now.getTime() + 6 * 24 * 3_600_000);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    ann.clock.now = new Date(ann.clock.now.getTime() + 24 * 3_600_000);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("remind");
    await a.dismissBackupOffer(ann.viewer);
    ann.clock.now = new Date(ann.clock.now.getTime() + 60 * 24 * 3_600_000);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
  });

  it("stores only ciphertext, and the key stays on the phone", async () => {
    const { c, ann, a } = await talking();
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    expect(made.key).toHaveLength(KEY_LENGTH);
    const stored = c.backups.get(ANN)!;
    expect(text(stored)).not.toMatch(/Hello Ben|Hi Ann|Dinner/);
    expect(text(stored)).not.toContain(made.key);
    // Kept only in this phone's keychain, so it can keep the backup current.
    expect(new TextDecoder().decode(ann.keychain.get(backupKeyName(ANN)))).toBe(made.key);
    expect([...ann.folder.files.values()].some((f) => f.includes(made.key))).toBe(false);
    // Nothing logged carries it.
    const logged = JSON.stringify([...jest.mocked(logWarn).mock.calls, ...jest.mocked(logError).mock.calls]);
    expect(logged).not.toContain(made.key);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    await a.keySeen(ann.viewer);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
  });

  it("keeps the backup current as messages arrive, once things settle", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    expect(c.backups.get(ANN)).toBe(first);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("waits for a pause after the last change, not the first", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS - 1_000);
    await settled();
    benSide.send("And another", []);
    await settled();
    ann.advance(2_000);
    await settled();
    expect(c.backups.get(ANN)).toBe(first);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("still stores waiting changes after a new key couldn't be made", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    ann.refuseBackups.value = true;
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual(NOT_BACKED_UP);
    ann.refuseBackups.value = false;
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("stores a change while a message waits for someone who has no phone set up, however often the list is read", async () => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" } });
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await a.turnOnBackup(ann.viewer, "key");
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const first = c.backups.get(ANN);
    (await a.openConversation(ann.viewer, started.conversationId)).send("Welcome!", []);
    await settled();
    for (let i = 0; i < 3; i += 1) {
      ann.advance(BACKUP_AFTER_MS / 2);
      await a.conversations(ann.viewer);
      await settled();
    }
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("stores a waiting backup when the app leaves the front", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    ann.setActive(false);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("tries a backup that failed again when the app leaves the front", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    ann.online.value = false;
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).toBe(first);
    ann.online.value = true;
    ann.setActive(false);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("turns off: the stored backup and the kept key go", async () => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    await expect(a.turnOffBackup(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.backups.has(ANN)).toBe(false);
    expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
  });

  it("isn't on when the server refuses the first backup, and a second try works", async () => {
    const { c, ann, a } = await talking();
    ann.refuseBackups.value = true;
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toEqual(NOT_BACKED_UP);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
    expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
    expect(ann.keychain.has(backupKeyIdName(ANN))).toBe(false);
    ann.refuseBackups.value = false;
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
  });

  it.each(["sealing", "saving the key's id"])("isn't on when %s fails on the phone before the upload", async (step) => {
    const { c, ann, a } = await talking();
    const { backupSeal, saveState } = ann.mls;
    if (step === "sealing") {
      ann.mls.backupSeal = async () => {
        throw new Error("no memory");
      };
    } else {
      ann.mls.saveState = async (name, bytes) => {
        if (name === backupKeyIdName(ANN)) throw new Error("keychain write failed");
        return saveState(name, bytes);
      };
    }
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toEqual(NOT_BACKED_UP);
    expect(c.backups.has(ANN)).toBe(false);
    expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
    Object.assign(ann.mls, { backupSeal, saveState });
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toMatchObject({ ok: true });
  });

  it.each(["the server refuses it", "sealing it fails"])("keeps the old key and backup on when a new key can't be stored because %s", async (cause) => {
    const { c, ann, a, benSide } = await talking();
    const first = await a.turnOnBackup(ann.viewer, "key");
    if (!first.ok) throw new Error("not on");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const { backupSeal } = ann.mls;
    if (cause === "sealing it fails") {
      ann.mls.backupSeal = async () => {
        throw new Error("no memory");
      };
    } else {
      ann.refuseBackups.value = true;
    }
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual(NOT_BACKED_UP);
    ann.mls.backupSeal = backupSeal;
    ann.refuseBackups.value = false;
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    expect(new TextDecoder().decode(ann.keychain.get(backupKeyName(ANN)))).toBe(first.key);
    const stored = c.backups.get(ANN);
    benSide.send("One more", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(stored);
    await expect(opens(c, first.key, 4)).resolves.toEqual({ ok: true });
  });

  it("gives the person their key when the phone fails after the server stored the backup", async () => {
    const { c, ann, a } = await talking();
    const { saveState } = ann.mls;
    const confirmed = () => parseHeldKeyId(ann.keychain.get(backupKeyIdName(ANN)) ?? null)?.confirmed;
    ann.mls.saveState = async (name, bytes) => {
      if (name === backupKeyIdName(ANN) && parseHeldKeyId(bytes)?.confirmed) throw new Error("keychain write failed");
      return saveState(name, bytes);
    };
    const made = await a.turnOnBackup(ann.viewer, "key");
    ann.mls.saveState = saveState;
    if (!made.ok) throw new Error("not on");
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
    expect(confirmed()).toBe(false);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(confirmed()).toBe(true);
    await expect(opens(c, made.key, 5)).resolves.toEqual({ ok: true });
  });

  it("leaves another phone's newer backup when this one couldn't note that its own was stored", async () => {
    const { c, ann, a } = await talking();
    const { saveState } = ann.mls;
    ann.mls.saveState = async (name, bytes) => {
      if (name === backupKeyIdName(ANN) && parseHeldKeyId(bytes)?.confirmed) throw new Error("keychain write failed");
      return saveState(name, bytes);
    };
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toMatchObject({ ok: true });
    ann.mls.saveState = saveState;
    const other = phone(c, ANN, 6);
    const o = other.start();
    await o.setUpMessages(other.viewer);
    await expect(replaceOlder(o, other.viewer, "key")).resolves.toMatchObject({ ok: true });
    const newer = c.backups.get(ANN);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).toEqual(newer);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
  });

  it("gives the person their key when the server never answers, and uploads the backup later", async () => {
    const { c, ann, a } = await talking();
    ann.loseBackups.value = true;
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    // Nothing says backup is on until the server has it.
    expect(made.stored).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "waiting" });
    expect(c.backups.has(ANN)).toBe(false);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "waiting" });
    ann.loseBackups.value = false;
    // Tried again with the app still open and nothing new to store.
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
  });

  it("keeps a new key whose backup record couldn't be written, and writes the record before the next upload", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const write = ann.folder.write;
    ann.folder.write = async (file, body) => {
      if (file.endsWith(BACKUP_RECORD_FILE)) throw new Error("disk full");
      return write(file, body);
    };
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    ann.folder.write = write;
    const sealedWithNew = c.backups.get(ANN);
    benSide.send("After the new key", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(sealedWithNew);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    expect(new TextDecoder().decode(ann.keychain.get(backupKeyName(ANN)))).toBe(made.key);
  });

  it("shows no key the server then refuses", async () => {
    const { ann, a } = await talking();
    const first = await a.turnOnBackup(ann.viewer, "key");
    if (!first.ok) throw new Error("not on");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    let refuse = () => {};
    jest.spyOn(ann.server, "replaceBackup").mockImplementation(() => new Promise((resolve) => (refuse = () => resolve("refused"))));
    const made = a.makeNewKey(ann.viewer);
    await settled();
    const shown = a.backupKey(ann.viewer);
    await settled();
    refuse();
    await expect(made).resolves.toMatchObject({ ok: false });
    await expect(shown).resolves.toEqual({ ok: true, key: first.key, stored: true });
  });

  it("keeps a new key whose answer never came, and the next upload stores it again", async () => {
    const { c, ann, a } = await talking();
    const first = await a.turnOnBackup(ann.viewer, "key");
    if (!first.ok) throw new Error("not on");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    ann.loseNextAnswer.value = true;
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    expect(new TextDecoder().decode(ann.keychain.get(backupKeyName(ANN)))).toBe(made.key);
    const stored = c.backups.get(ANN);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(stored);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    const later = phone(c, ANN, 4);
    const l = later.start();
    await l.setUpMessages(later.viewer);
    await expect(l.restoreBackup(later.viewer, made.key)).resolves.toEqual({ ok: true });
  });

  it("keeps backing up with a new key after a restart before its record was written", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const write = ann.folder.write;
    ann.folder.write = async (file, body) => {
      if (file.endsWith(BACKUP_RECORD_FILE)) throw new Error("disk full");
      return write(file, body);
    };
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    ann.folder.write = write;
    const restarted = ann.restart();
    await restarted.setUpMessages(ann.viewer);
    const sealedWithNew = c.backups.get(ANN);
    restarted.watchMessages(ann.viewer, () => undefined);
    benSide.send("After the restart", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).not.toBe(sealedWithNew);
    await expect(restarted.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    expect(new TextDecoder().decode(ann.keychain.get(backupKeyName(ANN)))).toBe(made.key);
  });

  it("stores a change still waiting for its upload before signing out", async () => {
    const { c, ann, a, benSide } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const first = c.backups.get(ANN);
    benSide.send("Just before sign-out", []);
    await settled();
    await a.leaveMessages(ANN, "delete");
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it.each(["delete", "keep"] as const)("keeps the stored backup at sign-out, and the key leaves the phone (%s)", async (how) => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    await a.leaveMessages(ANN, how);
    expect(c.backups.has(ANN)).toBe(true);
    expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
    expect(ann.folder.files.has(`${ANN}/${BACKUP_RECORD_FILE}`)).toBe(false);
  });
});

describe("restoring on a new phone", () => {
  async function newPhone() {
    const world = await talking();
    const made = await world.a.turnOnBackup(world.ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    const next = phone(world.c, ANN, 3);
    const n = next.start();
    await n.setUpMessages(next.viewer);
    return { ...world, key: made.key, next, n };
  }

  it("offers to restore, and with the key brings back the history, replies, reactions and photos", async () => {
    const { next, n, key, id } = await newPhone();
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restoreKey");
    // As the password app fills it: grouped with dashes.
    await expect(n.restoreBackup(next.viewer, savedKey(key))).resolves.toEqual({ ok: true });
    const view = await n.openConversation(next.viewer, id);
    await settled();
    const messages = view.get().messages;
    expect(messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann", "Dinner"]);
    expect(messages[1].replyTo).toBe(messages[0].id);
    expect(messages[0].reactions).toMatchObject([{ emoji: "👍", count: 1 }]);
    const photo = messages[2].photos[0];
    const uri = await view.photo(photo.id);
    expect(uri).not.toBeNull();
    await expect(next.disk.read(uri!)).resolves.toEqual(JPEG);
    // This phone keeps the backup current from now on.
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("none");
  });

  it("refuses to go on with a chat opened before the restore, which opens anew with its history and listens", async () => {
    const { next, n, key, id, benSide } = await newPhone();
    // The next message anyone sends brings the new phone in; it reads the ones after.
    benSide.send("Before it joined", []);
    await settled();
    const before = await n.openConversation(next.viewer, id);
    await settled();
    before.close();
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
    await expect(before.resume()).rejects.toMatchObject({ refused: true });
    const after = await n.openConversation(next.viewer, id);
    benSide.send("After the restore", []);
    await settled();
    await n.conversations(next.viewer);
    await settled();
    expect(after.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann", "Dinner", "After the restore"]);
    expect(before.get().messages.map((m) => m.text)).not.toContain("After the restore");
  });

  it("forgives spaces, lower case and the letters people mix up with digits", async () => {
    const { next, n, key } = await newPhone();
    const typed = key.toLowerCase().replace(/0/g, "o").replace(/1/g, "l").match(/.{1,4}/g)!.join(" ");
    await expect(n.restoreBackup(next.viewer, typed)).resolves.toEqual({ ok: true });
  });

  it("restores nothing with a wrong key, and the sixth try in an hour waits", async () => {
    const { next, n, key, id, c } = await newPhone();
    const wrong = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    for (let i = 0; i < 5; i += 1) await expect(n.restoreBackup(next.viewer, wrong)).resolves.toEqual({ ok: false, why: "wrong_key" });
    const waited = await n.restoreBackup(next.viewer, key);
    expect(waited).toEqual({ ok: false, why: "wait", until: new Date(c.serverClock.now.getTime() + 3_600_000).toISOString() });
    expect(next.folder.files.has(`${ANN}/${id}.json`)).toBe(false);
    c.serverClock.now = new Date(c.serverClock.now.getTime() + 3_600_001);
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
  });

  it("doesn't spend a try on something that can't be a key", async () => {
    const { next, n, key } = await newPhone();
    for (let i = 0; i < 6; i += 1) await expect(n.restoreBackup(next.viewer, "hello")).resolves.toEqual({ ok: false, why: "wrong_key" });
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
  });

  it("stops opening with the old key once a new key is made", async () => {
    const { ann, a, next, n, key } = await newPhone();
    // The test module's random bytes are fixed; a real phone's never repeat.
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    expect(made.key).not.toBe(key);
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: false, why: "wrong_key" });
    await expect(n.restoreBackup(next.viewer, made.key)).resolves.toEqual({ ok: true });
  });

  it("a phone holding the old key stops backing up once another phone makes a new one", async () => {
    const { c, ann, a, next, n, key, benSide } = await newPhone();
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
    n.watchMessages(next.viewer, () => undefined);
    await settled();
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    const sealedWithNew = c.backups.get(ANN);
    // The phone with the old key has something new to store.
    benSide.send("After the new key", []);
    await settled();
    next.advance(BACKUP_AFTER_MS);
    next.setActive(false);
    await settled();
    expect(c.backups.get(ANN)).toBe(sealedWithNew);
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "off" });
    expect(next.keychain.has(backupKeyName(ANN))).toBe(false);
    const third = phone(c, ANN, 4);
    const t = third.start();
    await t.setUpMessages(third.viewer);
    await expect(t.restoreBackup(third.viewer, key)).resolves.toEqual({ ok: false, why: "wrong_key" });
    await expect(t.restoreBackup(third.viewer, made.key)).resolves.toEqual({ ok: true });
  });

  it("a restore waits for a new key being made, then keeps the key that opens what it fetched", async () => {
    const { c, next, n, key } = await newPhone();
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
    next.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    let restoring: ReturnType<typeof n.restoreBackup> | null = null;
    const replace = next.server.replaceBackup;
    next.server.replaceBackup = async (...args) => {
      restoring = n.restoreBackup(next.viewer, key);
      await settled();
      return replace(...args);
    };
    const made = await n.makeNewKey(next.viewer);
    if (!made.ok) throw new Error("no new key");
    // Fetched after the new key replaced the backup, so the old key no longer opens it.
    await expect(restoring).resolves.toEqual({ ok: false, why: "wrong_key" });
    expect(new TextDecoder().decode(next.keychain.get(backupKeyName(ANN)))).toBe(made.key);
    expect(c.backups.has(ANN)).toBe(true);
  });

  it("starts fresh: no restore again, and the offer comes next", async () => {
    const { c, next, n } = await newPhone();
    const stored = c.backups.get(ANN);
    await n.startFresh(next.viewer);
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("offer");
    // Nothing is written over until this phone makes a key of its own.
    expect(c.backups.get(ANN)).toBe(stored);
  });

  it("never writes over the stored backup before restoring", async () => {
    const { c, next, n, benSide } = await newPhone();
    const stored = c.backups.get(ANN);
    benSide.send("While the new phone waits", []);
    await settled();
    n.watchMessages(next.viewer, () => undefined);
    await settled();
    next.advance(BACKUP_AFTER_MS);
    next.setActive(false);
    await settled();
    expect(c.backups.get(ANN)).toBe(stored);
  });
});

describe("a backup a passkey opens", () => {
  /** Ann's backup, turned on with a passkey her password app also has on `next`, a new phone. */
  async function onWithPasskey() {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    const made = await world.a.turnOnBackup(world.ann.viewer, "passkey");
    if (!made.ok) throw new Error("not on");
    const next = phone(world.c, ANN, 3);
    next.passkeys.value = f.passkeys();
    const n = next.start();
    await n.setUpMessages(next.viewer);
    return { ...world, f, made, next, n };
  }

  it("turns on with one request to the phone, and one brings the conversation back on a new phone", async () => {
    const { f, made, ann, a, next, n, id } = await onWithPasskey();
    expect(made.stored).toBe(true);
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restore");
    // Restoring asks the sign-in server for nothing, so it works while passkeys are off there.
    f.behaves.server = { name: "AuthApiError", status: 404, code: "passkey_disabled" };
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    const view = await n.openConversation(next.viewer, id);
    await settled();
    expect(view.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann", "Dinner"]);
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
  });

  it.each(["stored", "still waiting on this phone"])(
    "after a delete and reinstall, uploads nothing over the stored backup, and one request brings the conversation back (last key %s)",
    async (last) => {
      const f = fakePasskeys();
      const { c, ann, a, id, benSide } = await talking(f.passkeys());
      await a.turnOnBackup(ann.viewer, "passkey");
      const idName = backupKeyIdName(ANN);
      if (last !== "stored") ann.keychain.set(idName, heldKeyIdBytes({ ...parseHeldKeyId(ann.keychain.get(idName)!)!, confirmed: false }));
      const stored = c.backups.get(ANN);
      // iOS deletes the files with the app and keeps the keychain.
      ann.folder.files.clear();
      ann.stores.clear();
      const again = ann.restart();
      await again.setUpMessages(ann.viewer);
      await expect(again.backupPrompt(ann.viewer)).resolves.toBe("restore");
      again.watchMessages(ann.viewer, () => undefined);
      benSide.send("While the restore page shows", []);
      await settled();
      ann.advance(BACKUP_AFTER_MS);
      ann.setActive(false);
      await settled();
      expect(c.backups.get(ANN)).toBe(stored);
      await expect(again.restoreWithPasskey(ann.viewer)).resolves.toEqual({ ok: true });
      expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
      const view = await again.openConversation(ann.viewer, id);
      await settled();
      expect(view.get().messages.map((m) => m.text)).toEqual(expect.arrayContaining(["Hello Ben", "Hi Ann", "Dinner"]));
      await expect(again.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    },
  );

  it("also opens with the key the phone shows, and the new phone then knows of the passkey", async () => {
    const { ann, a, next, n } = await onWithPasskey();
    const key = await keyOn(a, ann.viewer);
    await expect(n.restoreBackup(next.viewer, savedKey(key))).resolves.toEqual({ ok: true });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    await expect(n.backupKey(next.viewer)).resolves.toEqual({ ok: true, key, stored: true });
  });

  it("sends and logs neither the secret nor the key, in any form", async () => {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    const { ann, a, c } = world;
    const calls: unknown[] = [];
    for (const name of ["replaceBackup", "saveBackup", "savePasskey", "storedBackup", "fetchBackup"] as const) {
      const real = ann.server[name] as (...args: unknown[]) => unknown;
      (ann.server as Record<string, unknown>)[name] = (...args: unknown[]) => {
        calls.push(args);
        return real(...args);
      };
    }
    await a.turnOnBackup(ann.viewer, "passkey");
    const first = await keyOn(a, ann.viewer);
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    await a.makeNewKey(ann.viewer);
    const second = await keyOn(a, ann.viewer);
    expect(calls.length).toBeGreaterThan(4);
    expect(f.secrets.length).toBeGreaterThan(0);
    const bytesOf = (value: unknown): string =>
      value instanceof Uint8Array ? Buffer.from(value).toString("latin1") : typeof value === "object" && value ? Object.values(value).map(bytesOf).join("|") : String(value);
    const everything = [
      bytesOf(calls),
      JSON.stringify(f.sent),
      ...[...c.backups.values()].map(bytesOf),
      JSON.stringify([...jest.mocked(logWarn).mock.calls, ...jest.mocked(logError).mock.calls]),
      ...[...ann.folder.files.values()].map(bytesOf),
    ].join("\n");
    for (const hidden of [...f.secrets, Buffer.from(first), Buffer.from(second), Buffer.from(savedKey(first))]) {
      for (const form of ["latin1", "base64", "base64url", "hex"] as const) expect(everything).not.toContain(hidden.toString(form));
    }
    for (const { credential } of f.sent as { credential: { clientExtensionResults: object } }[]) expect(credential.clientExtensionResults).toEqual({});
  });

  it("stays off after a cancel, and a second tap turns it on", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    f.behaves.next.push({ result: "declined" });
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({ ok: false, why: "declined" });
    expect(c.backups.has(ANN)).toBe(false);
    expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkeys: 0 });
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true });
  });

  it("isn't on when the passkey gives no secret, or there is no connection", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    f.behaves.secret = "never";
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({ ok: false, why: "needs_key" });
    f.behaves.server = { name: "AuthRetryableFetchError", status: 0 };
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({
      ok: false,
      why: "failed",
      message: "Couldn’t turn on backup. Check your connection and try again.",
    });
    expect(c.backups.has(ANN)).toBe(false);
  });

  it("stores the sealed key again with a backup whose answer never came, after a restart too", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.loseBackups.value = true;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    const restarted = ann.restart();
    await restarted.setUpMessages(ann.viewer);
    restarted.watchMessages(ann.viewer, () => undefined);
    ann.loseBackups.value = false;
    await restarted.backupStatus(ann.viewer);
    const view = await restarted.openConversation(ann.viewer, (await restarted.conversations(ann.viewer))[0].id);
    view.send("After the restart", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([f.registered[0]]);
    const next = phone(c, ANN, 3);
    next.passkeys.value = f.passkeys();
    const n = next.start();
    await n.setUpMessages(next.viewer);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });

  it.each(["with the app open", "at sign-out"])("stores a backup whose answer never came after a restart, with no new message, %s", async (when) => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.loseBackups.value = true;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    const restarted = ann.restart();
    ann.loseBackups.value = false;
    await restarted.setUpMessages(ann.viewer);
    await expect(restarted.backupStatus(ann.viewer)).resolves.toEqual({ state: "waiting", passkeys: 1 });
    expect(c.backups.has(ANN)).toBe(false);
    if (when === "at sign-out") await restarted.leaveMessages(ANN, "delete");
    else {
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      await expect(restarted.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    }
    expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([f.registered[0]]);
  });

  it("a new key made while the backup still waits asks for its passkey too", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.loseBackups.value = true;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    ann.loseBackups.value = false;
    await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true, stored: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([f.registered[0]]);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
  });

  it.each(["made a new key", "turned backup off"])("shows no key once another phone %s, and turns backup off here", async (what) => {
    const { ann, a, next, n } = await onWithPasskey();
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    next.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    if (what === "made a new key") await expect(n.makeNewKey(next.viewer)).resolves.toMatchObject({ ok: true });
    else await expect(n.turnOffBackup(next.viewer)).resolves.toEqual({ ok: true });
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({
      state: "off",
      passkeys: 0,
      ...(what === "made a new key" ? { stored: "passkey" } : {}),
    });
  });

  it("shows the key it holds with no connection, and while its backup still waits", async () => {
    const f = fakePasskeys();
    const { ann, a } = await talking(f.passkeys());
    ann.loseBackups.value = true;
    const made = await a.turnOnBackup(ann.viewer, "passkey");
    if (!made.ok) throw new Error("not on");
    ann.online.value = false;
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: true, key: made.key, stored: false });
    ann.online.value = true;
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: true, key: made.key, stored: false });
  });

  it("a new key asks for the passkey, and both open the new backup", async () => {
    const { c, f, ann, a, next, n } = await onWithPasskey();
    const old = await keyOn(a, ann.viewer);
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const made = await a.makeNewKey(ann.viewer);
    if (!made.ok) throw new Error("no new key");
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    await expect(opens(c, old, 4)).resolves.toEqual({ ok: false, why: "wrong_key" });
    await expect(opens(c, made.key, 5)).resolves.toEqual({ ok: true });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });

  it.each(["declined", "needs_key"] as const)("a new key changes nothing when the passkey is %s", async (why) => {
    const { c, f, ann, a, next, n } = await onWithPasskey();
    const before = c.backups.get(ANN);
    f.behaves.next.push(why === "declined" ? { result: "declined" } : { result: "failed", code: "TooOld" });
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why });
    expect(c.backups.get(ANN)).toBe(before);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });

  it("a new key isn't made while the phone can't tell whether a passkey opens the backup", async () => {
    const { c, ann, a } = await onWithPasskey();
    const before = c.backups.get(ANN);
    ann.online.value = false;
    await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: false, why: "failed" });
    ann.online.value = true;
    expect(c.backups.get(ANN)).toBe(before);
  });

  it("restores nothing after a cancel, then with a key when the passkey can't do it", async () => {
    const { f, ann, a, next, n } = await onWithPasskey();
    f.behaves.next.push({ result: "declined" }, { result: "failed", code: "TooOld" });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "declined" });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "needs_key" });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: "passkey" });
    await expect(n.restoreBackup(next.viewer, await keyOn(a, ann.viewer))).resolves.toEqual({ ok: true });
  });

  it("refuses a sealed key left from another backup", async () => {
    const { c, next, n } = await onWithPasskey();
    c.backupKeys.set(ANN, "e0000000-0000-4000-8000-000000000001");
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "needs_key" });
  });

  it("says so when another phone replaces the backup while it is being opened", async () => {
    const { ann, a, next, n } = await onWithPasskey();
    const fetch = next.server.fetchBackup;
    next.server.fetchBackup = async () => {
      next.server.fetchBackup = fetch;
      ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
      await a.makeNewKey(ann.viewer);
      return fetch();
    };
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({
      ok: false,
      why: "failed",
      message: "Your backup changed on another phone. Try again.",
    });
  });

  it("a backup an earlier version made still opens with its key, and asks for no passkey", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking();
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    const next = phone(c, ANN, 3);
    next.passkeys.value = f.passkeys();
    const n = next.start();
    await n.setUpMessages(next.viewer);
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restoreKey");
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "needs_key" });
    await expect(n.restoreBackup(next.viewer, made.key)).resolves.toEqual({ ok: true });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: 0 });
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("without the module, a key does it all", async () => {
    const { c, ann, a } = await talking(null);
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({ ok: false, why: "needs_key" });
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
  });
});

describe("several passkeys and one backup", () => {
  /** Ann's phone with backup on by one passkey, and a second made there since. */
  async function withSecond(secret: "always" | "on_use" | "never" = "always") {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    const passkeys = world.ann.passkeys.value!;
    if (!(await world.a.turnOnBackup(world.ann.viewer, "passkey")).ok) throw new Error("not on");
    const [first] = f.registered;
    // Deleted from the password app's list for a moment, so it makes another.
    f.kept.delete(first);
    f.behaves.secret = secret;
    const added = await passkeys.add();
    if (!added.ok) throw new Error("not added");
    f.kept.add(first);
    const newPhone = async (seed: number, only: string) => {
      const next = phone(world.c, ANN, seed);
      f.kept.clear();
      f.kept.add(only);
      next.passkeys.value = f.passkeys();
      const n = next.start();
      return { next, n };
    };
    return { ...world, f, first, added, passkeys, newPhone };
  }

  it("a passkey added here opens the backup on a new phone, and so does the one before it", async () => {
    const { c, ann, a, first, added, newPhone } = await withSecond();
    const before = c.backupPasskeys.get(ANN)![0];
    await expect(a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! })).resolves.toBe(true);
    expect(c.backupPasskeys.get(ANN)).toEqual([before, { id: added.id, sealed: expect.any(Uint8Array) }]);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 2 });
    for (const [seed, id] of [[4, first], [5, added.id]] as const) {
      const { next, n } = await newPhone(seed, id);
      await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    }
  });

  it("adds one to a backup only a key opened", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    await a.turnOnBackup(ann.viewer, "key");
    const added = await ann.passkeys.value!.add();
    if (!added.ok) throw new Error("not added");
    await expect(a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! })).resolves.toBe(true);
    expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([added.id]);
  });

  it.each(["the server can't be reached", "another phone made a new key", "backup is off"])("changes nothing when %s", async (when) => {
    const { c, ann, a, added } = await withSecond();
    if (when === "the server can't be reached") ann.online.value = false;
    if (when === "another phone made a new key") c.backupKeys.set(ANN, "e0000000-0000-4000-8000-000000000001");
    if (when === "backup is off") await a.turnOffBackup(ann.viewer);
    const before = [c.backups.get(ANN), JSON.stringify(c.backupPasskeys.get(ANN))];
    await expect(a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! })).resolves.toBe(false);
    expect([c.backups.get(ANN), JSON.stringify(c.backupPasskeys.get(ANN))]).toEqual(before);
  });

  it("says a passkey doesn't open the backup when the server refuses to store it", async () => {
    const { c, ann, a, added } = await withSecond();
    const before = [...c.backupPasskeys.get(ANN)!];
    const savePasskey = jest.spyOn(ann.server, "savePasskey").mockResolvedValueOnce(false);
    await expect(a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! })).resolves.toBe(false);
    expect(savePasskey).toHaveBeenCalledTimes(1);
    expect(c.backupPasskeys.get(ANN)).toEqual(before);
  });

  it("goes with a backup still waiting to be stored", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.loseBackups.value = true;
    await a.turnOnBackup(ann.viewer, "passkey");
    f.kept.clear();
    const added = await ann.passkeys.value!.add();
    if (!added.ok) throw new Error("not added");
    await expect(a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! })).resolves.toBe(true);
    expect(c.backups.has(ANN)).toBe(false);
    ann.loseBackups.value = false;
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual(f.registered);
  });

  it("a phone puts back its own copy, and leaves one another phone added", async () => {
    const { c, ann, a, added } = await withSecond();
    const theirs = { id: "b3RoZXI", sealed: new Uint8Array([1, 2]) };
    await a.openBackupWith(ann.viewer, { id: added.id, secret: added.secret! });
    const [first, second] = c.backupPasskeys.get(ANN)!;
    c.backupPasskeys.set(ANN, [theirs, first]);
    await a.backupPrompt(ann.viewer);
    await settled();
    expect(c.backupPasskeys.get(ANN)).toEqual([theirs, first, second]);
  });

  describe("a new key", () => {
    async function both() {
      const world = await withSecond();
      await world.a.openBackupWith(world.ann.viewer, { id: world.added.id, secret: world.added.secret! });
      world.f.native.usePasskey.mockClear();
      world.ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
      return world;
    }

    it("asks for each passkey in turn, and all those confirmed open it", async () => {
      const { c, ann, a, f, first, added } = await both();
      const made = await a.makeNewKey(ann.viewer);
      expect(made).toMatchObject({ ok: true, stored: true });
      expect(made).not.toHaveProperty("dropped");
      expect(f.native.usePasskey.mock.calls.map((call) => call[3])).toEqual([[first], [added.id]]);
      expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([first, added.id]);
    });

    it("changes nothing when a passkey started opening the backup while the person was confirming", async () => {
      const { c, ann, a, first, added } = await both();
      const key = ann.keychain.get(backupKeyName(ANN));
      const replace = ann.server.replaceBackup;
      const later = { id: "added-meanwhile", sealed: new Uint8Array([1]) };
      ann.server.replaceBackup = async (...args) => {
        c.backupPasskeys.set(ANN, [...(c.backupPasskeys.get(ANN) ?? []), later]);
        return replace(...args);
      };
      await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: false });
      expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([first, added.id, later.id]);
      expect(ann.keychain.get(backupKeyName(ANN))).toEqual(key);
    });

    it("drops the one the person didn't confirm, and says so", async () => {
      const { c, ann, a, f, first, added, newPhone } = await both();
      f.behaves.next.push({ result: "declined" });
      await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true, dropped: true });
      expect(c.backupPasskeys.get(ANN)?.map((p) => p.id)).toEqual([added.id]);
      const gone = await newPhone(4, first);
      await expect(gone.n.restoreWithPasskey(gone.next.viewer)).resolves.toMatchObject({ ok: false });
      const kept = await newPhone(5, added.id);
      await expect(kept.n.restoreWithPasskey(kept.next.viewer)).resolves.toEqual({ ok: true });
    });

    it("isn't made when none is confirmed", async () => {
      const { c, ann, a, f } = await both();
      const before = [c.backups.get(ANN), c.backupKeys.get(ANN), c.backupPasskeys.get(ANN)];
      f.behaves.next.push({ result: "declined" }, { result: "failed", code: "TooOld" });
      await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why: "declined" });
      expect([c.backups.get(ANN), c.backupKeys.get(ANN), c.backupPasskeys.get(ANN)]).toEqual(before);
    });
  });
});

describe("signing in with a passkey on a new phone", () => {
  async function signedIn() {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    if (!(await world.a.turnOnBackup(world.ann.viewer, "passkey")).ok) throw new Error("not on");
    const next = phone(world.c, ANN, 3);
    next.passkeys.value = f.passkeys();
    await next.passkeys.value.signIn();
    jest.clearAllMocks();
    return { ...world, f, next, n: next.start() };
  }

  it("brings the messages back with no second request, and Messages waits for it", async () => {
    const { f, next, n, id } = await signedIn();
    const restoring = n.restoreAfterSignIn(next.viewer);
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("none");
    await restoring;
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(f.native.signIn).not.toHaveBeenCalled();
    const view = await n.openConversation(next.viewer, id);
    await settled();
    expect(view.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann", "Dinner"]);
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    expect(next.passkeys.value!.takeSignIn()).toBeNull();
  });

  it("is waited for by Home too, which then has nothing to offer", async () => {
    const { f, next, n } = await signedIn();
    await expect(n.offerRestoreOnHome(next.viewer)).resolves.toBe(false);
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("isn't skipped while the last person's try is still ending", async () => {
    const { ben, next, n } = await signedIn();
    const enabled = next.server.enabled;
    let answer = () => undefined as void;
    next.server.enabled = () => new Promise((resolve) => (answer = () => resolve(false)));
    const last = n.restoreAfterSignIn(ben.viewer);
    await next.passkeys.value!.signIn();
    next.server.enabled = enabled;
    await n.restoreAfterSignIn(next.viewer);
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
    answer();
    await last;
  });

  it("is still waited for when the last person's try ends while it runs", async () => {
    const { ben, next, n } = await signedIn();
    const { enabled, fetchBackup } = next.server;
    let endLast = () => undefined as void;
    next.server.enabled = () => new Promise((resolve) => (endLast = () => resolve(false)));
    const last = n.restoreAfterSignIn(ben.viewer);
    await next.passkeys.value!.signIn();
    next.server.enabled = enabled;
    let fetched = () => undefined as void;
    const held = new Promise<void>((resolve) => (fetched = resolve));
    next.server.fetchBackup = async (...args) => {
      await held;
      return fetchBackup(...args);
    };
    const restoring = n.restoreAfterSignIn(next.viewer);
    endLast();
    await last;

    const asked = jest.fn();
    const prompt = n.backupPrompt(next.viewer).finally(asked);
    const home = n.offerRestoreOnHome(next.viewer).finally(asked);
    await settled();
    expect(asked).not.toHaveBeenCalled();
    fetched();
    await expect(prompt).resolves.toBe("none");
    await expect(home).resolves.toBe(false);
    await restoring;
    await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
  });

  it("tries once: after a failure the restore page asks, as before", async () => {
    const { f, next, n } = await signedIn();
    const fetch = next.server.fetchBackup;
    next.server.fetchBackup = async () => null;
    await n.restoreAfterSignIn(next.viewer);
    next.server.fetchBackup = fetch;
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restore");
    expect(next.passkeys.value!.takeSignIn()).toBeNull();
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
  });

  it.each(["is waiting for approval", "has Messages off", "signed in with a passkey that opens nothing", "signed out", "deleted their account"])(
    "restores nothing, sets nothing up and keeps no secret for a person who %s",
    async (who) => {
      const { c, next, n } = await signedIn();
      const viewer = who === "is waiting for approval" ? { ...next.viewer, role: "pending" as const } : next.viewer;
      if (who === "has Messages off") next.server.enabled = async () => false;
      if (who === "signed in with a passkey that opens nothing") c.backupPasskeys.set(ANN, []);
      if (who === "signed out") await n.leaveMessages(ANN, "keep");
      if (who === "deleted their account") await n.forgetMessages(ANN);
      const fetched = jest.spyOn(next.server, "fetchBackup");
      await n.restoreAfterSignIn(viewer);
      expect(fetched).not.toHaveBeenCalled();
      expect(next.keychain.size).toBe(0);
      expect(next.passkeys.value!.takeSignIn()).toBeNull();
    },
  );

  it.each([
    ["signs out", (n: MessagesBackend) => n.leaveMessages(ANN, "keep")],
    ["deletes their account", (n: MessagesBackend) => n.forgetMessages(ANN)],
  ])("forgets the passkey's secret as the person %s, with no restore tried", async (_, leaves) => {
    const { next, n } = await signedIn();
    await leaves(n);
    expect(next.passkeys.value!.takeSignIn()).toBeNull();
  });

  it("leaves a phone that started fresh as it is", async () => {
    const { next, n } = await signedIn();
    const held = next.passkeys.value!.takeSignIn;
    next.passkeys.value!.takeSignIn = () => null;
    await n.setUpMessages(next.viewer);
    await n.startFresh(next.viewer);
    next.passkeys.value!.takeSignIn = held;
    const fetched = jest.spyOn(next.server, "fetchBackup");
    await n.restoreAfterSignIn(next.viewer);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("whether this phone keeps a backup", () => {
  it("is told without opening Messages, one still waiting included", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(false);
    ann.loseBackups.value = true;
    await a.turnOnBackup(ann.viewer, "passkey");
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(true);
    const next = phone(c, ANN, 3);
    await expect(next.start().backupOnHere(next.viewer)).resolves.toBe(false);
    expect(next.keychain.size).toBe(0);
    next.mls.loadState = async () => Promise.reject(new Error("locked"));
    await expect(next.start().backupOnHere(next.viewer)).rejects.toMatchObject({ reference: "ref" });
  });

  it.each([true, false])("is no after a delete and reinstall, whose kept key has no messages beside it (stored: %s)", async (confirmed) => {
    const { ann, a } = await talking(fakePasskeys().passkeys());
    await a.turnOnBackup(ann.viewer, "passkey");
    const name = backupKeyIdName(ANN);
    ann.keychain.set(name, heldKeyIdBytes({ ...parseHeldKeyId(ann.keychain.get(name)!)!, confirmed }));
    ann.folder.files.clear();
    ann.stores.clear();
    const again = ann.restart();
    expect(ann.keychain.has(name)).toBe(true);
    await expect(again.backupOnHere(ann.viewer)).resolves.toBe(false);
  });

  it("is yes after a restart, and when its record was never written", async () => {
    const { ann, a } = await talking(fakePasskeys().passkeys());
    await a.turnOnBackup(ann.viewer, "passkey");
    await expect(ann.restart().backupOnHere(ann.viewer)).resolves.toBe(true);
    ann.folder.files.delete(`${ANN}/${BACKUP_RECORD_FILE}`);
    await expect(ann.restart().backupOnHere(ann.viewer)).resolves.toBe(true);
  });

  it("is no once another phone made a new key or turned backup off, and unknown while the server can't say", async () => {
    const { c, ann, a } = await talking(fakePasskeys().passkeys());
    await a.turnOnBackup(ann.viewer, "passkey");
    const keyId = c.backupKeys.get(ANN)!;
    c.backupKeys.set(ANN, "e0000000-0000-4000-8000-000000000001");
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(false);
    c.backupKeys.set(ANN, keyId);
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(true);
    ann.online.value = false;
    await expect(a.backupOnHere(ann.viewer)).rejects.toMatchObject({ reference: "ref" });
    ann.online.value = true;
    c.backups.delete(ANN);
    c.backupKeys.delete(ANN);
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(false);
  });
});

describe("never loses a good backup", () => {
  /** Ann's backup, stored by one phone, and a second phone of hers that has not restored it. */
  async function secondPhone(how: "passkey" | "key" = "passkey") {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    const made = await world.a.turnOnBackup(world.ann.viewer, how);
    if (!made.ok) throw new Error("not on");
    const next = phone(world.c, ANN, 3);
    next.passkeys.value = f.passkeys();
    next.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const n = next.start();
    await n.setUpMessages(next.viewer);
    const kept = () => [world.c.backups.get(ANN), world.c.backupKeys.get(ANN), world.c.backupPasskeys.get(ANN)];
    f.native.createPasskey.mockClear();
    return { ...world, f, key: made.key, next, n, kept, before: kept() };
  }

  describe.each(["passkey", "key"] as const)("turning on with a %s", (how) => {
    it("on a phone that hasn't restored changes nothing and says a backup is stored", async () => {
      const { c, f, next, n, kept, before } = await secondPhone();
      await expect(n.turnOnBackup(next.viewer, how)).resolves.toEqual({
        ok: false,
        why: "stored",
        stored: { keyId: c.backupKeys.get(ANN), opens: "passkey", fresh: false },
      });
      expect(kept()).toEqual(before);
      // Nor is the person asked for a passkey first.
      expect(f.native.createPasskey).not.toHaveBeenCalled();
      expect(f.native.usePasskey).not.toHaveBeenCalled();
      // Naming the backup isn't enough: only Start fresh lets it be replaced.
      await expect(n.turnOnBackup(next.viewer, how, c.backupKeys.get(ANN))).resolves.toMatchObject({ ok: false, why: "stored" });
      expect(kept()).toEqual(before);
      await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    });

    it("after signing out and in again changes nothing", async () => {
      const { ann, a, kept } = await secondPhone();
      await a.leaveMessages(ANN, "delete");
      ann.signsIn();
      const before = kept();
      await expect(a.turnOnBackup(ann.viewer, how)).resolves.toMatchObject({ ok: false, why: "stored" });
      expect(kept()).toEqual(before);
    });

    it("is refused while the phone can't tell whether a backup is stored", async () => {
      const { next, n, kept, before, f } = await secondPhone();
      next.server.storedBackup = async () => null;
      await expect(n.turnOnBackup(next.viewer, how)).resolves.toMatchObject({ ok: false, why: "failed" });
      expect(kept()).toEqual(before);
      expect(f.native.usePasskey).not.toHaveBeenCalled();
    });

    it("after Start fresh asks first, and replaces only the backup that was named", async () => {
      const { c, next, n, kept, before, key } = await secondPhone();
      await n.startFresh(next.viewer);
      const asked = await n.turnOnBackup(next.viewer, how);
      expect(asked).toMatchObject({ ok: false, why: "stored", stored: { fresh: true } });
      await expect(n.turnOnBackup(next.viewer, how, "e0000000-0000-4000-8000-000000000001")).resolves.toMatchObject({ ok: false, why: "stored" });
      expect(kept()).toEqual(before);
      await expect(n.turnOnBackup(next.viewer, how, c.backupKeys.get(ANN))).resolves.toMatchObject({ ok: true, stored: true });
      await expect(opens(c, key, 4)).resolves.toEqual({ ok: false, why: "wrong_key" });
    });

    it("leaves a backup another phone stored between the check and the write", async () => {
      const { c, ann, a, next } = await secondPhone();
      await a.turnOffBackup(ann.viewer);
      const n = next.restart();
      const replace = next.server.replaceBackup;
      next.server.replaceBackup = async (...args) => {
        next.server.replaceBackup = replace;
        await a.turnOnBackup(ann.viewer, "key");
        return replace(...args);
      };
      await expect(n.turnOnBackup(next.viewer, how)).resolves.toEqual({ ok: false, why: "failed", message: "Your backup changed on another phone. Try again." });
      await expect(opens(c, await keyOn(a, ann.viewer), 4)).resolves.toEqual({ ok: true });
      await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: "key" });
    });
  });

  describe("a backup another phone stores while Face ID is open", () => {
    it("is kept when this phone turns backup on", async () => {
      const { c, f, ann, a, next, n } = await secondPhone();
      await a.turnOffBackup(ann.viewer);
      const use = f.native.usePasskey.getMockImplementation()!;
      f.native.usePasskey.mockImplementationOnce(async (...args) => {
        await a.turnOnBackup(ann.viewer, "key");
        return use(...args);
      });
      await expect(n.turnOnBackup(next.viewer, "passkey")).resolves.toMatchObject({ ok: false, why: "stored" });
      await expect(opens(c, await keyOn(a, ann.viewer), 4)).resolves.toEqual({ ok: true });
    });

    it("is kept when this phone makes a new key", async () => {
      const { c, f, ann, a, next, n } = await secondPhone();
      await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
      const use = f.native.usePasskey.getMockImplementation()!;
      f.native.usePasskey.mockImplementationOnce(async (...args) => {
        await n.makeNewKey(next.viewer);
        return use(...args);
      });
      await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why: "changed" });
      await expect(opens(c, await keyOn(n, next.viewer), 4)).resolves.toEqual({ ok: true });
    });
  });

  it.each(["passkey", "key"] as const)("turning on with a %s while backup is on keeps the key the person saved", async (how) => {
    const { c, f, ann, a, key, kept, before } = await secondPhone("key");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(8);
    await expect(a.turnOnBackup(ann.viewer, how)).resolves.toEqual({ ok: false, why: "already", stored: true });
    expect(kept()).toEqual(before);
    expect(f.native.createPasskey).not.toHaveBeenCalled();
    await expect(opens(c, key, 4)).resolves.toEqual({ ok: true });
  });

  it("turning on again while the first backup still waits keeps its key", async () => {
    const { c, ann, a } = await talking(fakePasskeys().passkeys());
    ann.loseBackups.value = true;
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    ann.loseBackups.value = false;
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(8);
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({ ok: false, why: "already", stored: false });
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
  });

  it("can't say what to show while the stored backup can't be read, and offers nothing", async () => {
    const { next, n } = await secondPhone();
    next.online.value = false;
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("unknown");
    next.online.value = true;
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restore");
  });

  it.each(["passkey", "key"] as const)("Settings knows of a stored backup a %s opens, before and after Start fresh, until it is restored", async (how) => {
    const { next, n, key } = await secondPhone(how);
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: how });
    await n.startFresh(next.viewer);
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: how });
    next.online.value = false;
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: "unknown" });
    next.online.value = true;
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: how === "passkey" ? 1 : 0 });
  });

  it("Start fresh is forgotten once the phone has a backup of its own", async () => {
    const { ann, a, next, n } = await secondPhone();
    await expect(replaceOlder(n, next.viewer, "key")).resolves.toMatchObject({ ok: true });
    // The first phone takes it back, and the second finds out.
    await a.makeNewKey(ann.viewer);
    await expect(replaceOlder(a, ann.viewer, "key")).resolves.toMatchObject({ ok: true });
    await expect(n.backupKey(next.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    await expect(n.turnOnBackup(next.viewer, "key")).resolves.toMatchObject({ why: "stored", stored: { fresh: false } });
  });

  it("Start fresh is forgotten once the phone has restored the backup", async () => {
    const { ann, a, next, n, key } = await secondPhone();
    await n.startFresh(next.viewer);
    await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
    await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true });
    await expect(n.backupKey(next.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    await expect(n.turnOnBackup(next.viewer, "key")).resolves.toMatchObject({ why: "stored", stored: { fresh: false } });
  });

  it.each(["made a new key", "turned backup off"])("a phone makes no new key once another phone %s, and turns backup off", async (what) => {
    const { f, ann, a, next, n, kept } = await secondPhone();
    await n.restoreWithPasskey(next.viewer);
    if (what === "made a new key") await expect(n.makeNewKey(next.viewer)).resolves.toMatchObject({ ok: true });
    else await expect(n.turnOffBackup(next.viewer)).resolves.toEqual({ ok: true });
    const before = kept();
    f.native.usePasskey.mockClear();
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    expect(kept()).toEqual(before);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
    // Asked again, it still makes none.
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    expect(kept()).toEqual(before);
  });

  describe("an unanswered write tried again", () => {
    /** The write of Ann's new key that got no answer: whether it arrived, and what was stored before. */
    async function unanswered(arrived: boolean) {
      const world = await secondPhone();
      const { ann, a, next, n } = world;
      await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
      ann.mls.createStoreKey = async () => new Uint8Array(32).fill(8);
      (arrived ? ann.loseNextAnswer : ann.loseBackups).value = true;
      const made = await a.makeNewKey(ann.viewer);
      if (!made.ok) throw new Error("no new key");
      expect(made.stored).toBe(false);
      return { ...world, newKey: made.key };
    }

    it.each([true, false])("leaves a backup another phone stored since (arrived: %s)", async (arrived) => {
      const { c, ann, next, n, kept } = await unanswered(arrived);
      if (arrived) {
        await expect(n.backupKey(next.viewer)).resolves.toEqual({ ok: false, why: "changed" });
        await expect(replaceOlder(n, next.viewer, "key")).resolves.toMatchObject({ ok: true });
      }
      else await expect(n.makeNewKey(next.viewer)).resolves.toMatchObject({ ok: true });
      const before = kept();
      ann.loseBackups.value = false;
      const restarted = ann.restart();
      await restarted.setUpMessages(ann.viewer);
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      expect(kept()).toEqual(before);
      await expect(restarted.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off", stored: arrived ? "key" : "passkey" });
      await expect(opens(c, await keyOn(n, next.viewer), 5)).resolves.toEqual({ ok: true });
    });

    it.each([
      ["the backup from before is still there", false],
      ["it had arrived", true],
    ])("stores it when %s", async (_what, arrived) => {
      const { c, ann, a, newKey } = await unanswered(arrived);
      ann.loseBackups.value = false;
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
      await expect(opens(c, newKey, 5)).resolves.toEqual({ ok: true });
    });

    it("stores it when no backup is left", async () => {
      const { c, ann, a, next, n, newKey } = await unanswered(false);
      await n.turnOffBackup(next.viewer);
      ann.loseBackups.value = false;
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
      await expect(opens(c, newKey, 5)).resolves.toEqual({ ok: true });
    });

    it("leaves any other backup when an earlier version didn't note what it was replacing", async () => {
      const { ann, kept } = await unanswered(false);
      const held = parseHeldKeyId(ann.keychain.get(backupKeyIdName(ANN))!)!;
      ann.keychain.set(backupKeyIdName(ANN), new TextEncoder().encode(JSON.stringify({ keyId: held.keyId, confirmed: false })));
      const before = kept();
      ann.loseBackups.value = false;
      const restarted = ann.restart();
      await restarted.setUpMessages(ann.viewer);
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      expect(kept()).toEqual(before);
    });
  });

  describe("a key the person hasn't seen", () => {
    it("stays offered when the page closed was still showing the key before it", async () => {
      const { ann, a } = await talking();
      const first = await a.turnOnBackup(ann.viewer, "key");
      ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
      const next = await a.makeNewKey(ann.viewer);
      if (!first.ok || !next.ok) throw new Error("no key");
      await a.keySeen(ann.viewer, first.key);
      await expect(a.backupPrompt(ann.viewer)).resolves.toBe("unseenKey");
      await a.keySeen(ann.viewer, next.key);
      await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    });

    it.each(["turning on with a key", "making a new key"])("is offered when the app was closed while %s", async (what) => {
      const f = fakePasskeys();
      const { ann, a } = await talking(f.passkeys());
      if (what === "making a new key") await a.turnOnBackup(ann.viewer, "passkey");
      ann.loseNextAnswer.value = true;
      const made = await (what === "making a new key" ? a.makeNewKey(ann.viewer) : a.turnOnBackup(ann.viewer, "key"));
      if (!made.ok) throw new Error("no key");
      const restarted = ann.restart();
      await restarted.setUpMessages(ann.viewer);
      await expect(restarted.backupPrompt(ann.viewer)).resolves.toBe("unseenKey");
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      // Stored meanwhile, and still not seen.
      await expect(restarted.backupPrompt(ann.viewer)).resolves.toBe("unseenKey");
      await expect(restarted.backupKey(ann.viewer)).resolves.toEqual({ ok: true, key: made.key, stored: true });
      await restarted.keySeen(ann.viewer);
      await expect(restarted.backupPrompt(ann.viewer)).resolves.toBe("none");
      const again = ann.restart();
      await again.setUpMessages(ann.viewer);
      await expect(again.backupPrompt(ann.viewer)).resolves.toBe("none");
    });

    it("isn't offered after turning on with a passkey, or once the key page was closed with Done", async () => {
      const f = fakePasskeys();
      const { ann, a } = await talking(f.passkeys());
      await a.turnOnBackup(ann.viewer, "passkey");
      await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
      await a.makeNewKey(ann.viewer);
      await a.keySeen(ann.viewer);
      await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    });
  });

  it("doesn't offer a key again to someone who left its page while an upload still runs", async () => {
    const { ann, a } = await talking();
    ann.loseBackups.value = true;
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toMatchObject({ ok: true, stored: false });
    let giveUp = () => {};
    jest.spyOn(ann.server, "replaceBackup").mockImplementation(() => new Promise((resolve) => (giveUp = () => resolve("unknown"))));
    ann.setActive(false);
    await settled();
    // The keychain answers the note that the key was seen after everything Messages reads.
    const { loadState } = ann.mls;
    let slow = true;
    ann.mls.loadState = async (name) => {
      if (slow && name === backupKeyIdName(ANN)) {
        slow = false;
        await settled();
      }
      return loadState(name);
    };
    const noted = a.keySeen(ann.viewer);
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    giveUp();
    await noted;
    const restarted = ann.restart();
    await restarted.setUpMessages(ann.viewer);
    await expect(restarted.backupPrompt(ann.viewer)).resolves.toBe("none");
  });

  it.each(["passkey id", "sealed key", "both"])("puts back a %s changed on the server when Messages opens", async (what) => {
    const { c, ann, a, next, n } = await secondPhone();
    const [good] = c.backupPasskeys.get(ANN)!;
    if (what === "both") c.backupPasskeys.delete(ANN);
    else c.backupPasskeys.set(ANN, [what === "passkey id" ? { ...good, id: "b3RoZXI" } : { ...good, sealed: good.sealed.map((b) => b ^ 1) }]);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toMatchObject({ ok: false });
    await expect(a.backupPrompt(ann.viewer)).resolves.toBe("none");
    await settled();
    expect(c.backupPasskeys.get(ANN)).toContainEqual(good);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });

  it("writes nothing back when the stored passkey is the one it holds, and turns off when the backup is another's", async () => {
    const { ann, a, next, n, kept } = await secondPhone();
    const savePasskey = jest.spyOn(ann.server, "savePasskey");
    await a.backupPrompt(ann.viewer);
    await settled();
    expect(savePasskey).not.toHaveBeenCalled();
    await n.restoreWithPasskey(next.viewer);
    await n.makeNewKey(next.viewer);
    const before = kept();
    await a.backupPrompt(ann.viewer);
    await settled();
    expect(savePasskey).not.toHaveBeenCalled();
    expect(kept()).toEqual(before);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
  });

  it("a phone that restored with the passkey puts back a passkey copy damaged since", async () => {
    const { c, next, n } = await secondPhone();
    const [good] = c.backupPasskeys.get(ANN)!;
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    c.backupPasskeys.set(ANN, [{ ...good, sealed: good.sealed.map((b) => b ^ 1) }]);
    await n.backupPrompt(next.viewer);
    await settled();
    expect(c.backupPasskeys.get(ANN)).toContainEqual(good);
  });

  describe("a phone that restored by typing the key", () => {
    it("doesn't write a damaged passkey copy back over another phone's good one", async () => {
      const { c, ann, a, next, n, key } = await secondPhone();
      const [good] = c.backupPasskeys.get(ANN)!;
      c.backupPasskeys.set(ANN, [{ ...good, sealed: good.sealed.map((b) => b ^ 1) }]);
      await expect(n.restoreBackup(next.viewer, key)).resolves.toEqual({ ok: true });
      await a.backupPrompt(ann.viewer);
      await settled();
      expect(c.backupPasskeys.get(ANN)).toContainEqual(good);
      const restarted = next.restart();
      await restarted.backupPrompt(next.viewer);
      await settled();
      expect(c.backupPasskeys.get(ANN)).toContainEqual(good);
      await expect(restarted.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    });
  });

  describe("turning backup off", () => {
    it("leaves a backup another phone has stored since, and turns off here only", async () => {
      const { c, ann, a, next, n, kept } = await secondPhone();
      await expect(replaceOlder(n, next.viewer, "passkey")).resolves.toMatchObject({ ok: true });
      const before = kept();
      await expect(a.turnOffBackup(ann.viewer)).resolves.toEqual({ ok: true, another: true });
      expect(kept()).toEqual(before);
      expect(ann.keychain.has(backupKeyName(ANN))).toBe(false);
      expect(ann.keychain.has(backupKeyIdName(ANN))).toBe(false);
      await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: "passkey" });
      await expect(n.backupStatus(next.viewer)).resolves.toMatchObject({ state: "on" });
      await expect(opens(c, await keyOn(n, next.viewer), 5)).resolves.toEqual({ ok: true });
    });

    it.each([true, false])("deletes what its own unanswered write was to replace, or that write (arrived: %s)", async (arrived) => {
      const { c, ann, a } = await secondPhone();
      ann.mls.createStoreKey = async () => new Uint8Array(32).fill(8);
      (arrived ? ann.loseNextAnswer : ann.loseBackups).value = true;
      await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true, stored: false });
      await expect(a.turnOffBackup(ann.viewer)).resolves.toEqual({ ok: true });
      expect(c.backups.has(ANN)).toBe(false);
      await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkeys: 0 });
    });

    it("stays on when the server can't be reached", async () => {
      const { ann, a, kept, before } = await secondPhone();
      ann.online.value = false;
      await expect(a.turnOffBackup(ann.viewer)).resolves.toMatchObject({ ok: false });
      ann.online.value = true;
      expect(kept()).toEqual(before);
      await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "on" });
    });

    it("changes nothing while the phone can't read which key it holds", async () => {
      const { ann, a, kept, before } = await secondPhone();
      ann.mls.createStoreKey = async () => new Uint8Array(32).fill(8);
      ann.loseBackups.value = true;
      await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true, stored: false });
      const { loadState } = ann.mls;
      ann.mls.loadState = async (name) => {
        if (name === backupKeyIdName(ANN)) throw new Error("keychain read failed");
        return loadState(name);
      };
      await expect(a.turnOffBackup(ann.viewer)).resolves.toMatchObject({ ok: false });
      ann.mls.loadState = loadState;
      expect(kept()).toEqual(before);
      expect(ann.keychain.has(backupKeyName(ANN))).toBe(true);
      expect(ann.keychain.has(backupKeyIdName(ANN))).toBe(true);
    });

    it.each(["here", "because another phone did"])("isn't left saying backup is on when the app is closed between the two deletes, turned off %s", async (where) => {
      const { ann, a, next, n } = await secondPhone();
      if (where !== "here") {
        await n.restoreWithPasskey(next.viewer);
        await n.turnOffBackup(next.viewer);
      }
      const { deleteState } = ann.mls;
      let deletes = 0;
      ann.mls.deleteState = async (name) => {
        deletes += 1;
        if (deletes > 1) throw new Error("closed");
        return deleteState(name);
      };
      if (where === "here") await a.turnOffBackup(ann.viewer);
      else await a.backupKey(ann.viewer);
      ann.mls.deleteState = deleteState;
      const restarted = ann.restart();
      await restarted.setUpMessages(ann.viewer);
      await expect(restarted.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkeys: 0 });
    });
  });

  it("asks to try again when the passkey failed in a way that may pass, and changes nothing", async () => {
    const { f, ann, a, next, n, kept, before } = await secondPhone();
    f.behaves.next.push({ result: "failed", code: "AuthorizationError.1004" }, { result: "failed", code: "AuthorizationError.1004" });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "try_again" });
    await expect(a.makeNewKey(ann.viewer)).resolves.toEqual({ ok: false, why: "try_again" });
    expect(kept()).toEqual(before);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });
});
