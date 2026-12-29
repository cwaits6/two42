import type { Viewer } from "@/data/types";
import { logError, logWarn } from "@/log";

import { backupKeyIdName, backupKeyName, BACKUP_RECORD_FILE, heldKeyIdBytes, KEY_LENGTH, parseHeldKeyId, savedKey } from "./backup";
import { BACKUP_AFTER_MS } from "./index";
import type { Passkeys } from "./passkey";
import { fakePasskeys } from "./testPasskeys";
import { fakeChurch, phone, settled } from "./testWorld";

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
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toEqual(NOT_BACKED_UP);
    ann.refuseBackups.value = false;
    ann.advance(BACKUP_AFTER_MS);
    await settled();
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
    await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toEqual(NOT_BACKED_UP);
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
    await expect(o.turnOnBackup(other.viewer, "key")).resolves.toMatchObject({ ok: true });
    const newer = c.backups.get(ANN);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backups.get(ANN)).toEqual(newer);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "off" });
  });

  it("gives the person their key when the server never answers, and uploads the backup later", async () => {
    const { c, ann, a } = await talking();
    ann.online.value = false;
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    // Nothing says backup is on until the server has it.
    expect(made.stored).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "waiting" });
    expect(c.backups.has(ANN)).toBe(false);
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: "waiting" });
    ann.online.value = true;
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
    const made = await a.turnOnBackup(ann.viewer, "key");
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

  it("keeps a new key whose answer never came, and the next upload stores it again", async () => {
    const { c, ann, a } = await talking();
    const first = await a.turnOnBackup(ann.viewer, "key");
    if (!first.ok) throw new Error("not on");
    ann.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    ann.loseNextAnswer.value = true;
    const made = await a.turnOnBackup(ann.viewer, "key");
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
    const made = await a.turnOnBackup(ann.viewer, "key");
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
    await a.forgetMessages(ANN);
    expect(c.backups.get(ANN)).not.toBe(first);
  });

  it("keeps the stored backup at sign-out, and the key leaves the phone", async () => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    await a.forgetMessages(ANN);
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
    const made = await a.turnOnBackup(ann.viewer, "key");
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
    const made = await a.turnOnBackup(ann.viewer, "key");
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
    const making = n.turnOnBackup(next.viewer, "key");
    const restoring = n.restoreBackup(next.viewer, key);
    const made = await making;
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
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkey: true });
    await expect(n.backupPrompt(next.viewer)).resolves.toBe("restore");
    // Restoring asks the sign-in server for nothing, so it works while passkeys are off there.
    f.behaves.server = { name: "AuthApiError", status: 404, code: "passkey_disabled" };
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    const view = await n.openConversation(next.viewer, id);
    await settled();
    expect(view.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann", "Dinner"]);
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkey: true });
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
      await expect(again.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkey: true });
    },
  );

  it("also opens with the key the phone shows, and the new phone then knows of the passkey", async () => {
    const { ann, a, next, n } = await onWithPasskey();
    const key = await keyOn(a, ann.viewer);
    await expect(n.restoreBackup(next.viewer, savedKey(key))).resolves.toEqual({ ok: true });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkey: true });
    await expect(n.backupKey(next.viewer)).resolves.toEqual({ ok: true, key });
  });

  it("sends and logs neither the secret nor the key, in any form", async () => {
    const f = fakePasskeys();
    const world = await talking(f.passkeys());
    const { ann, a, c } = world;
    const calls: unknown[] = [];
    for (const name of ["replaceBackup", "saveBackup", "storedBackup", "fetchBackup"] as const) {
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
    expect(calls).toHaveLength(5);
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
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkey: false });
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
    ann.online.value = false;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    const restarted = ann.restart();
    await restarted.setUpMessages(ann.viewer);
    restarted.watchMessages(ann.viewer, () => undefined);
    ann.online.value = true;
    await restarted.backupStatus(ann.viewer);
    const view = await restarted.openConversation(ann.viewer, (await restarted.conversations(ann.viewer))[0].id);
    view.send("After the restart", []);
    await settled();
    ann.advance(BACKUP_AFTER_MS);
    await settled();
    expect(c.backupPasskeys.get(ANN)?.id).toBe(f.registered[0]);
    const next = phone(c, ANN, 3);
    next.passkeys.value = f.passkeys();
    const n = next.start();
    await n.setUpMessages(next.viewer);
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
  });

  it.each(["with the app open", "at sign-out"])("stores a backup whose answer never came after a restart, with no new message, %s", async (when) => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.online.value = false;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    const restarted = ann.restart();
    ann.online.value = true;
    await restarted.setUpMessages(ann.viewer);
    await expect(restarted.backupStatus(ann.viewer)).resolves.toEqual({ state: "waiting", passkey: true });
    expect(c.backups.has(ANN)).toBe(false);
    if (when === "at sign-out") await restarted.forgetMessages(ANN);
    else {
      ann.advance(BACKUP_AFTER_MS);
      await settled();
      await expect(restarted.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkey: true });
    }
    expect(c.backupPasskeys.get(ANN)?.id).toBe(f.registered[0]);
  });

  it("a new key made while the backup still waits asks for its passkey too", async () => {
    const f = fakePasskeys();
    const { c, ann, a } = await talking(f.passkeys());
    ann.online.value = false;
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toMatchObject({ ok: true, stored: false });
    ann.online.value = true;
    await expect(a.makeNewKey(ann.viewer)).resolves.toMatchObject({ ok: true, stored: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    expect(c.backupPasskeys.get(ANN)?.id).toBe(f.registered[0]);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkey: true });
  });

  it.each(["made a new key", "turned backup off"])("shows no key once another phone %s, and turns backup off here", async (what) => {
    const { ann, a, next, n } = await onWithPasskey();
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: true });
    next.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    if (what === "made a new key") await expect(n.makeNewKey(next.viewer)).resolves.toMatchObject({ ok: true });
    else await expect(n.turnOffBackup(next.viewer)).resolves.toEqual({ ok: true });
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: false, why: "changed" });
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "off", passkey: false });
  });

  it("shows the key it holds with no connection, and while its backup still waits", async () => {
    const f = fakePasskeys();
    const { ann, a } = await talking(f.passkeys());
    ann.online.value = false;
    const made = await a.turnOnBackup(ann.viewer, "passkey");
    if (!made.ok) throw new Error("not on");
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: true, key: made.key });
    ann.online.value = true;
    await expect(a.backupKey(ann.viewer)).resolves.toEqual({ ok: true, key: made.key });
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
    f.behaves.next.push(why === "declined" ? { result: "declined" } : { result: "failed", code: "AuthorizationError.1004" });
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
    f.behaves.next.push({ result: "declined" }, { result: "failed", code: "AuthorizationError.1004" });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "declined" });
    await expect(n.restoreWithPasskey(next.viewer)).resolves.toEqual({ ok: false, why: "needs_key" });
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "off", passkey: false });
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
      await a.turnOnBackup(ann.viewer, "key");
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
    await expect(n.backupStatus(next.viewer)).resolves.toEqual({ state: "on", passkey: false });
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("without the module, as on Android today, a key does it all", async () => {
    const { c, ann, a } = await talking(null);
    await expect(a.turnOnBackup(ann.viewer, "passkey")).resolves.toEqual({ ok: false, why: "needs_key" });
    const made = await a.turnOnBackup(ann.viewer, "key");
    if (!made.ok) throw new Error("not on");
    await expect(opens(c, made.key, 4)).resolves.toEqual({ ok: true });
  });
});
