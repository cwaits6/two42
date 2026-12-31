import { createPasskeyBackend, type PasskeyDb } from "@/auth/passkeys";
import { shareKeyName, type MessageShare } from "@/push/messageShare";
import type { Viewer } from "@/data/types";

import { backupKeyName } from "./backup";
import { storeKeyName } from "./device";
import { createMessages, type MessagesDeps } from "./index";
import { LOCK_DAYS_MS, OPEN_REASON } from "./lock";
import type { Passkeys } from "./passkey";
import { fakePasskeys } from "./testPasskeys";
import { fakeChurch, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const GROUP = "50000000-0000-4000-8000-000000000001";
const DAY = 24 * 60 * 60 * 1000;

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));

type Phone = ReturnType<typeof phone>;

/** Ann and Ben, with a direct message and a group chat that each hold a message, read on Ann's phone. */
async function talking() {
  const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" } });
  const chat = c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false });
  const ann = phone(c, ANN, 1);
  const ben = phone(c, BEN, 2);
  const a = ann.start();
  const b = ben.start();
  await a.setUpMessages(ann.viewer);
  await b.setUpMessages(ben.viewer);
  const started = await b.startDirect(ben.viewer, ANN);
  if (!started.ok) throw new Error("not started");
  const direct = await b.openConversation(ben.viewer, started.conversationId);
  const group = await b.openConversation(ben.viewer, chat);
  direct.send("Hello Ann", []);
  group.send("Hello group", []);
  await settled();
  await a.conversations(ann.viewer);
  await settled();
  return { c, ann, ben, a, b, id: started.conversationId, chat, direct, group };
}

/** Signs out by hand, as the app does: the messages first, then the sign-in goes. */
async function signOut(ann: Phone, a: ReturnType<Phone["start"]>, how: "keep" | "delete" = "keep") {
  await a.leaveMessages(ANN, how);
  ann.signedOut();
  await a.sweepMessages();
}

const textsIn = (ann: Phone, id: string) =>
  (JSON.parse(ann.folder.files.get(`${ANN}/${id}.json`) ?? '{"messages":[]}') as { messages: { text: string }[] }).messages.map((m) => m.text);

const readable = (ann: Phone) => [...ann.folder.files.keys()].filter((name) => name.startsWith(`${ANN}/`));
const isLocked = (ann: Phone) => ann.folder.files.has(`locks/${ANN}/sealed`);
const annsDevice = (c: Awaited<ReturnType<typeof talking>>["c"]) => [...c.devices].find(([, d]) => d.profileId === ANN)?.[0];

describe("signing out and back in", () => {
  it.each([["with backup off", false], ["with backup on", true]])("brings everything back after one prompt, %s", async (_, backup) => {
    const { c, ann, a, id, chat, direct, group } = await talking();
    if (backup) await expect(a.turnOnBackup(ann.viewer, "key")).resolves.toMatchObject({ ok: true });
    const device = annsDevice(c);
    const key = ann.keychain.get(backupKeyName(ANN));

    await signOut(ann, a);
    expect(readable(ann)).toEqual([]);
    expect(ann.keychain.size).toBe(0);
    expect(ann.lock.prompts).toEqual([]);

    direct.send("While you were out", []);
    group.send("To everyone", []);
    await settled();

    ann.signsIn();
    const changes = jest.fn();
    a.watchMessages(ann.viewer, changes);
    await settled();
    await expect(a.messagesLock(ann.viewer)).resolves.toBe("locked");
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    await settled();

    expect(ann.lock.prompts).toEqual([{ profileId: ANN, reason: OPEN_REASON }]);
    expect(annsDevice(c)).toBe(device);
    // Before any Messages screen was opened.
    expect(textsIn(ann, id)).toEqual(["Hello Ann", "While you were out"]);
    expect(textsIn(ann, chat)).toEqual(["Hello group", "To everyone"]);
    expect(changes).toHaveBeenCalled();
    expect(isLocked(ann)).toBe(false);
    await expect(a.backupStatus(ann.viewer)).resolves.toMatchObject({ state: backup ? "on" : "off" });
    expect(ann.keychain.get(backupKeyName(ANN))).toEqual(key);
    await expect(a.backupPrompt(ann.viewer)).resolves.not.toMatch(/restore/);
    await expect(a.messagesNotices(ann.viewer)).resolves.toEqual({ notice: null, warning: "none" });
  });

  it("does the same after a restart in between, and asks nothing on later launches", async () => {
    const { ann, a, id } = await talking();
    await signOut(ann, a);
    const again = ann.restart();
    ann.signsIn();
    await again.sweepMessages();
    await expect(again.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    const later = ann.restart();
    await later.sweepMessages();
    await expect(later.messagesLock(ann.viewer)).resolves.toBe("open");
    await expect(later.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(ann.lock.prompts).toHaveLength(1);
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("tells the server the day it was signed out, and that it is in use again", async () => {
    const { c, ann, a } = await talking();
    const device = annsDevice(c)!;
    const at = ann.clock.now.toISOString();
    await signOut(ann, a);
    expect(c.devices.get(device)?.signedOutAt).toBe(at);
    ann.signsIn();
    await a.unlockMessages(ann.viewer, false);
    expect(c.devices.get(device)?.signedOutAt).toBeNull();
  });

  it("locks without the server when the phone is offline", async () => {
    const { ann, a, id } = await talking();
    ann.online.value = false;
    await signOut(ann, a);
    expect(isLocked(ann)).toBe(true);
    ann.online.value = true;
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("leaves no message, sender, conversation id or key where an ordinary read of the files and the keychain finds it", async () => {
    const { ann, a, id, chat } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const keys = [...ann.keychain.values()].map((bytes) => Buffer.from(bytes));
    const everything = () => [...ann.folder.files].map(([name, text]) => `${name}\n${text}`).join("\n");
    for (const there of ["Hello Ann", "Hello group", BEN, id, chat]) expect(everything()).toContain(there);
    await signOut(ann, a);
    const all = everything();
    for (const secret of ["Hello Ann", "Hello group", BEN, id, chat, ...keys.flatMap((k) => [k.toString("base64"), k.toString("utf8")])]) {
      expect(all).not.toContain(secret);
    }
    expect([...ann.keychain.keys()]).toEqual([]);
  });

  it("sends the server nothing about the lock but the device and the day", async () => {
    const { ann, a, c } = await talking();
    const set = jest.spyOn(ann.server, "setSignedOut");
    const register = jest.spyOn(ann.server, "registerDevice");
    await signOut(ann, a);
    expect(set.mock.calls).toEqual([[annsDevice(c), ann.clock.now.toISOString()]]);
    expect(register).not.toHaveBeenCalled();
  });

  it("does not hand over later messages from a chat the person was removed from meanwhile", async () => {
    const { c, ann, a, chat, group } = await talking();
    await signOut(ann, a);
    c.leaveGroup(GROUP, ANN);
    group.send("After Ann left", []);
    await settled();
    ann.signsIn();
    a.watchMessages(ann.viewer, () => undefined);
    await a.unlockMessages(ann.viewer, false);
    await settled();
    expect([...ann.folder.files.values()].join("\n")).not.toContain("After Ann left");
    expect(ann.folder.files.has(`${ANN}/${chat}.json`)).toBe(false);
  });

  it("does not set Messages up again between the sign-out's cleanup and the end of the sign-in", async () => {
    const { ann, a } = await talking();
    a.watchMessages(ann.viewer, () => undefined);
    await a.leaveMessages(ANN, "delete");
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    expect(readable(ann)).toEqual([]);
    expect(ann.keychain.size).toBe(0);
  });
});

describe("the prompt", () => {
  async function lockedOut() {
    const world = await talking();
    await signOut(world.ann, world.a);
    world.ann.signsIn();
    world.a.watchMessages(world.ann.viewer, () => undefined);
    await settled();
    return world;
  }

  it("deletes nothing when it is canceled, isn't shown again by itself, and brings the messages back with Try again", async () => {
    const { c, ann, a, id, direct } = await lockedOut();
    const files = [...ann.folder.files].filter(([name]) => name.startsWith(`locks/${ANN}/`));
    ann.lock.answers.push("declined");
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("locked");
    expect([...ann.folder.files].filter(([name]) => name.startsWith(`locks/${ANN}/`))).toEqual(files);
    expect(c.devices.size).toBe(2);

    // Later launches of the same sign-in.
    const later = ann.restart();
    await later.sweepMessages();
    await expect(later.unlockMessages(ann.viewer, false)).resolves.toBe("locked");
    expect(ann.lock.prompts).toHaveLength(1);
    await expect(later.setUpMessages(ann.viewer)).resolves.toEqual({ ok: false, message: "Your messages are locked on this phone." });
    await expect(later.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);

    direct.send("Still locked", []);
    later.watchMessages(ann.viewer, () => undefined);
    await settled();
    await expect(later.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    await settled();
    expect(textsIn(ann, id)).toEqual(["Hello Ann", "Still locked"]);
  });

  it("asks again by itself after a call or leaving the app, and at the next sign-in", async () => {
    const { ann, a } = await lockedOut();
    ann.lock.answers.push("interrupted", "declined", "declined");
    await a.unlockMessages(ann.viewer, false);
    await a.unlockMessages(ann.viewer, false);
    await a.unlockMessages(ann.viewer, false);
    expect(ann.lock.prompts).toHaveLength(2);
    // As after a password change or reset: another sign-in, the same lock.
    ann.signsIn();
    await a.unlockMessages(ann.viewer, false);
    expect(ann.lock.prompts).toHaveLength(3);
    await expect(a.unlockMessages(ann.viewer, true)).resolves.toBe("open");
  });

  it("keeps the first day of the lock when the person signs out again before passing it", async () => {
    const { c, ann, a } = await lockedOut();
    const first = c.devices.get(annsDevice(c)!)?.signedOutAt;
    ann.lock.answers.push("declined");
    await a.unlockMessages(ann.viewer, false);
    ann.advance(40 * DAY);
    await expect(a.signOutChoice(ANN)).resolves.toBe("lock");
    await signOut(ann, a);
    expect(c.devices.get(annsDevice(c)!)?.signedOutAt).toBe(first);
    ann.advance(50 * DAY);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(false);
  });

  it("opens nothing for someone signed out while it was up", async () => {
    const { ann, a } = await lockedOut();
    let answer = () => undefined as void;
    ann.lock.hold.value = new Promise((resolve) => (answer = resolve));
    const asked = a.unlockMessages(ann.viewer, false);
    await settled();
    ann.signedOut();
    answer();
    await expect(asked).resolves.toBe("locked");
    expect(readable(ann)).toEqual([]);
    expect(ann.keychain.size).toBe(0);
    expect(isLocked(ann)).toBe(true);
  });

  it("stays locked, and can be tried again, when the opened messages can't be put back", async () => {
    const { ann, a, id } = await lockedOut();
    ann.lock.fails.finish = true;
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("locked");
    expect(ann.keychain.size).toBe(0);
    ann.lock.fails.finish = false;
    await expect(a.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });
});

describe("a sign-in that ends on its own", () => {
  it("locks the next time the app runs, asks for nothing, and comes back after one prompt", async () => {
    const { ann, id, direct } = await talking();
    ann.signedOut();
    const next = ann.restart();
    await next.sweepMessages();
    expect(ann.lock.prompts).toEqual([]);
    expect(isLocked(ann)).toBe(true);
    expect(readable(ann)).toEqual([]);
    direct.send("Meanwhile", []);
    await settled();
    ann.signsIn();
    next.watchMessages(ann.viewer, () => undefined);
    await next.unlockMessages(ann.viewer, false);
    await settled();
    expect(textsIn(ann, id)).toEqual(["Hello Ann", "Meanwhile"]);
  });

  it("locks while the app is open too, and closes the messages", async () => {
    const { ann, a } = await talking();
    ann.signedOut();
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect([...ann.stores.values()].some((store) => store.open)).toBe(false);
  });

  it("never counts a sign-in the phone couldn't read as ended", async () => {
    const { ann, a } = await talking();
    const before = readable(ann);
    ann.saved.value = "unreadable";
    ann.signedInAs.value = null;
    await a.sweepMessages();
    expect(readable(ann)).toEqual(before);
    expect(isLocked(ann)).toBe(false);
    expect(ann.signIn.asked).toEqual([]);
  });

  it("changes nothing when the same person signs in again first", async () => {
    const { ann, a, id } = await talking();
    ann.signedOut();
    ann.signsIn();
    await a.sweepMessages();
    await expect(a.messagesLock(ann.viewer)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect(ann.lock.prompts).toEqual([]);
  });

  it("tries again later when the messages couldn't be locked, and keeps them", async () => {
    const { ann, a, id } = await talking();
    ann.lock.fails.lock = true;
    ann.signedOut();
    await a.sweepMessages();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    ann.lock.fails.lock = false;
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(readable(ann)).toEqual([]);
  });

  it("deletes everything once the server says the account is gone", async () => {
    const { ann, a } = await talking();
    ann.signIn.answer = "no_account";
    ann.signedOut();
    await a.sweepMessages();
    expect([...ann.folder.files.keys()]).toEqual([]);
    expect(ann.keychain.size).toBe(0);
  });

  it("deletes a lock made earlier once the account is gone, and nothing on an unclear answer", async () => {
    const { ann, a } = await talking();
    ann.signIn.answer = "unclear";
    await signOut(ann, a);
    expect(isLocked(ann)).toBe(true);
    ann.signIn.answer = "no_account";
    await ann.restart().sweepMessages();
    expect([...ann.folder.files.keys()]).toEqual([]);
  });
});

describe("when something goes wrong", () => {
  const lockFiles = (ann: Phone) => [...ann.folder.files].filter(([name]) => name.startsWith(`locks/${ANN}/`));

  it.each([["set", true], ["none", false]] as const)("deletes a deleted account's messages even when they can't be locked (passcode %s)", async (passcode, signedOutByHand) => {
    const { ann, a } = await talking();
    ann.lock.passcode.value = passcode;
    ann.lock.fails.lock = true;
    ann.signIn.answer = "unclear";
    if (signedOutByHand) await a.leaveMessages(ANN, "keep");
    ann.signedOut();
    await a.sweepMessages();
    expect(readable(ann)).not.toEqual([]);
    ann.signIn.answer = "no_account";
    ann.signIn.asked.push = () => {
      // A passcode set while the server is asked changes nothing about an account that is gone.
      ann.lock.passcode.value = "set";
      return 1;
    };
    await a.sweepMessages();
    expect([...ann.folder.files.keys()]).toEqual([]);
    expect(ann.keychain.size).toBe(0);
  });

  it("deletes nothing of a deleted account's when the same person's sign-in is back by the time the server answers", async () => {
    const { ann, a, id } = await talking();
    ann.lock.fails.lock = true;
    ann.signIn.answer = "no_account";
    ann.signIn.asked.push = () => {
      ann.signsIn();
      return 1;
    };
    ann.signedOut();
    await a.sweepMessages();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it.each([
    ["the passcode was removed", (ann: Phone) => void (ann.lock.passcode.value = "none")],
    ["the phone can't say whether it has a passcode", (ann: Phone) => void (ann.lock.passcode.value = "unknown")],
    ["there is no space to lock them", (ann: Phone) => void (ann.lock.fails.lock = true)],
  ])("keeps the messages at a sign-out that didn't ask to delete them, and tells the server the day, when %s", async (_, breaks) => {
    const { c, ann, a, id } = await talking();
    const keys = [...ann.keychain.keys()];
    breaks(ann);
    await a.leaveMessages(ANN, "keep");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect([...ann.keychain.keys()]).toEqual(keys);
    expect(c.devices.get(annsDevice(c)!)?.signedOutAt).toBe(ann.clock.now.toISOString());

    ann.signedOut();
    ann.lock.passcode.value = "set";
    ann.lock.fails.lock = false;
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(readable(ann)).toEqual([]);
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect(c.devices.get(annsDevice(c)!)?.signedOutAt).toBeNull();
  });

  it("tells the server the phone is in use again when it was never locked", async () => {
    const { c, ann, a } = await talking();
    ann.lock.fails.lock = true;
    await a.leaveMessages(ANN, "keep");
    ann.signedOut();
    expect(c.devices.get(annsDevice(c)!)?.signedOutAt).toEqual(expect.any(String));
    ann.signsIn();
    await expect(a.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.devices.get(annsDevice(c)!)?.signedOutAt).toBeNull();
  });

  it("deletes nothing while the phone can't tell whether the lock's key is there, and opens it once it can", async () => {
    const { c, ann, a, id } = await talking();
    await signOut(ann, a);
    const sealed = lockFiles(ann);
    const devices = [...c.devices.keys()];
    const unchanged = () => expect(lockFiles(ann)).toEqual(sealed);
    ann.lock.unclear.value = true;

    await a.sweepMessages();
    unchanged();
    ann.signsIn();
    await a.sweepMessages();
    await expect(a.signOutChoice(ANN)).resolves.toBe("lock");
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("locked");
    await expect(a.setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
    await expect(a.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: null });
    unchanged();
    await signOut(ann, a);
    unchanged();
    expect([...c.devices.keys()]).toEqual(devices);
    expect(ann.lock.prompts).toEqual([]);

    ann.lock.unclear.value = false;
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it.each(["is damaged", "can't be read"])("counts a conversation file that %s as messages, and never deletes it unasked", async (how) => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } });
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await expect(a.signOutChoice(ANN)).resolves.toBe("none");
    const file = `${ANN}/c0000000-0000-4000-8000-000000000003.json`;
    ann.folder.files.set(file, "{");
    const read = ann.folder.read;
    if (how === "can't be read") {
      ann.folder.read = async (name) => {
        if (name === file) throw new Error("disk");
        return read(name);
      };
    }
    await expect(a.signOutChoice(ANN)).resolves.toBe("lock");
    ann.lock.passcode.value = "none";
    await expect(a.signOutChoice(ANN)).resolves.toBe("delete");
    ann.lock.passcode.value = "set";
    await a.leaveMessages(ANN, "keep");
    expect(isLocked(ann)).toBe(true);
    ann.signedOut();
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(ann.folder.files.get(file)).toBe("{");
  });

  it("deletes in a later run the readable messages and keys that were left when locking was cut short", async () => {
    const { ann, a, id } = await talking();
    const { remove } = ann.folder;
    const { deleteState } = ann.mls;
    const busy = async () => {
      throw new Error("busy");
    };
    ann.folder.remove = busy;
    ann.mls.deleteState = busy;
    ann.signedOut();
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect(ann.keychain.size).toBeGreaterThan(0);

    ann.folder.remove = remove;
    ann.mls.deleteState = deleteState;
    const next = ann.restart();
    await next.sweepMessages();
    expect(readable(ann)).toEqual([]);
    expect(ann.keychain.size).toBe(0);
    ann.signsIn();
    await expect(next.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("keeps the messages it put back when the last step fails once the lock has gone", async () => {
    const { ann, a, id } = await talking();
    const keys = [...ann.keychain.keys()].sort();
    await signOut(ann, a);
    ann.signsIn();
    ann.lock.fails.finished = true;
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(isLocked(ann)).toBe(false);
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect([...ann.keychain.keys()].sort()).toEqual(keys);
  });
});

describe("a phone with no passcode", () => {
  async function without() {
    const world = await talking();
    world.ann.lock.passcode.value = "none";
    return world;
  }

  it("deletes at once when the person signs out by hand, and says nothing about it later", async () => {
    const { c, ann, a } = await without();
    await expect(a.signOutChoice(ANN)).resolves.toBe("delete");
    await signOut(ann, a, "delete");
    expect([...ann.folder.files.keys()]).toEqual([]);
    expect(annsDevice(c)).toBeUndefined();
    ann.signsIn();
    await expect(a.messagesNotices(ann.viewer)).resolves.toEqual({ notice: null, warning: "none" });
  });

  it("deletes after a sign-in ended on its own only once the server confirms it, and says why once", async () => {
    const { c, ann, a } = await without();
    await a.turnOnBackup(ann.viewer, "key");
    const session = (ann.saved.value as { sessionId: string }).sessionId;
    const old = annsDevice(c)!;
    const backup = c.backups.get(ANN);
    ann.signedOut();
    await a.sweepMessages();
    expect(ann.signIn.asked).toEqual([[ANN, session]]);
    expect(readable(ann)).toEqual([]);
    expect(ann.keychain.size).toBe(0);

    ann.signsIn();
    const next = ann.restart();
    await next.sweepMessages();
    await expect(next.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.devices.has(old)).toBe(false);
    expect(annsDevice(c)).toBeDefined();
    await expect(next.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: "noPasscode" });
    await expect(next.offerRestoreOnHome(ann.viewer)).resolves.toBe(true);
    await next.noticeShown(ann.viewer);
    await expect(ann.restart().messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: null });
    expect(c.backups.get(ANN)).toBe(backup);
  });

  it.each(["unclear", "active"] as const)("deletes nothing on the answer %s, and asks again later", async (answer) => {
    const { ann, a, id } = await without();
    ann.signIn.answer = answer;
    ann.signedOut();
    await a.sweepMessages();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    ann.signIn.answer = "ended";
    await a.sweepMessages();
    expect(ann.signIn.asked).toHaveLength(2);
    expect(readable(ann)).toEqual([]);
  });

  it("asks nothing, and deletes nothing, for messages another server gave the phone", async () => {
    const { ann, id } = await without();
    ann.signedOut();
    const file = `locks/${ANN}.json`;
    ann.folder.files.set(file, JSON.stringify({ ...JSON.parse(ann.folder.files.get(file)!), url: "https://other.test" }));
    await ann.restart().sweepMessages();
    expect(ann.signIn.asked).toEqual([]);
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("deletes nothing while the phone can't say whether it has a passcode", async () => {
    const { ann, a, id } = await without();
    ann.lock.passcode.value = "unknown";
    ann.signedOut();
    await a.sweepMessages();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect(ann.signIn.asked).toEqual([]);
  });

  it("locks instead when a passcode was set before the check succeeded, or while it ran", async () => {
    const first = await without();
    first.ann.signIn.answer = "unclear";
    first.ann.signedOut();
    await first.a.sweepMessages();
    first.ann.lock.passcode.value = "set";
    first.ann.signIn.answer = "ended";
    await first.a.sweepMessages();
    expect(isLocked(first.ann)).toBe(true);

    const second = await without();
    second.ann.signedOut();
    second.ann.signIn.asked.push = (...about) => {
      second.ann.lock.passcode.value = "set";
      return Array.prototype.push.apply(second.ann.signIn.asked, about);
    };
    await second.a.sweepMessages();
    expect(isLocked(second.ann)).toBe(true);
  });

  it("changes nothing when the same person signs in while the server is asked", async () => {
    const { ann, a, id } = await without();
    ann.signedOut();
    ann.signIn.asked.push = () => {
      ann.signsIn();
      return 1;
    };
    await a.sweepMessages();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    expect(ann.keychain.has(storeKeyName(ANN))).toBe(true);
  });

  it("says nothing later when there were no messages to lose", async () => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } });
    const ann = phone(c, ANN, 1);
    ann.lock.passcode.value = "none";
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await expect(a.signOutChoice(ANN)).resolves.toBe("none");
    ann.signedOut();
    await a.sweepMessages();
    ann.signsIn();
    await expect(a.messagesNotices(ann.viewer)).resolves.toEqual({ notice: null, warning: "none" });
  });

  it("warns early, stays quiet once dismissed, and warns again after a passcode was set and removed", async () => {
    const { ann, a } = await without();
    const warning = async () => (await a.messagesNotices(ann.viewer)).warning;
    await expect(warning()).resolves.toBe("backupOff");
    await a.turnOnBackup(ann.viewer, "key");
    await expect(warning()).resolves.toBe("backupOn");
    await a.dismissPasscodeWarning(ann.viewer);
    await expect(warning()).resolves.toBe("none");
    await ann.restart().sweepMessages();
    await expect(warning()).resolves.toBe("none");
    ann.lock.passcode.value = "set";
    await expect(warning()).resolves.toBe("none");
    ann.lock.passcode.value = "none";
    await expect(warning()).resolves.toBe("backupOn");
  });
});

describe("what can no longer be opened", () => {
  it("says once that a removed passcode ended it, sets the phone up as new and offers the backup", async () => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    await a.dismissRestoreOnHome(ann.viewer);
    await signOut(ann, a);
    ann.lock.removePasscode();
    ann.lock.passcode.value = "set";
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(ann.lock.prompts).toEqual([]);
    await expect(a.setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    await expect(a.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: "passcodeRemoved" });
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(true);
    expect([...c.devices.values()].filter((d) => d.profileId === ANN)).toHaveLength(1);
  });

  it("deletes a lock after 90 days when the app next runs, not before", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.advance(LOCK_DAYS_MS - 1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(false);
    expect(readable(ann)).toEqual([]);
  });

  it("keeps the days already counted when the clock is set back, also after a restart", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.advance(80 * DAY);
    await a.sweepMessages();
    ann.advance(-60 * DAY);
    await a.sweepMessages();
    const next = ann.restart();
    ann.advance(10 * DAY - 1);
    await next.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(1);
    ann.signsIn();
    await expect(next.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    expect(ann.lock.prompts).toEqual([]);
    expect(isLocked(ann)).toBe(false);
    await expect(next.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: "expired" });
  });

  it("counts each lock from its own first day", async () => {
    const { ann, a, id } = await talking();
    for (let n = 0; n < 2; n++) {
      await signOut(ann, a);
      ann.advance(80 * DAY);
      await a.sweepMessages();
      expect(isLocked(ann)).toBe(true);
      ann.signsIn();
      await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    }
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("counts from the day of the lock when the phone's own record of it is lost", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.folder.files.delete(`locks/${ANN}.json`);
    ann.advance(LOCK_DAYS_MS - 1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(false);
  });

  it("keeps the days since the lock when that record is lost and the clock is then set back", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.folder.files.delete(`locks/${ANN}.json`);
    ann.advance(80 * DAY);
    await a.sweepMessages();
    ann.advance(-60 * DAY);
    await a.sweepMessages();
    ann.advance(10 * DAY - 1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(false);
  });

  it("doesn't open a lock older than 90 days even when no sweep ran, says so once and offers the backup", async () => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const backup = c.backups.get(ANN);
    await signOut(ann, a);
    ann.advance(LOCK_DAYS_MS);
    ann.signsIn();
    const next = ann.restart();
    await expect(next.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    expect(ann.lock.prompts).toEqual([]);
    await expect(next.conversations(ann.viewer)).resolves.not.toContainEqual(expect.objectContaining({ preview: "Hello Ann" }));
    await expect(next.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: "expired" });
    await expect(next.offerRestoreOnHome(ann.viewer)).resolves.toBe(true);
    expect(c.backups.get(ANN)).toBe(backup);
  });

  it("ends while the person is signed in and had canceled the prompt", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.signsIn();
    ann.lock.answers.push("declined");
    await a.unlockMessages(ann.viewer, false);
    ann.advance(LOCK_DAYS_MS);
    await expect(a.messagesLock(ann.viewer)).resolves.toBe("open");
    await expect(a.messagesNotices(ann.viewer)).resolves.toMatchObject({ notice: "expired" });
  });
});

describe("deleting", () => {
  it("takes everything from the phone when chosen at sign-out, a lock from before included, and leaves the backup", async () => {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    await signOut(ann, a);
    ann.signsIn();
    await signOut(ann, a, "delete");
    expect([...ann.folder.files.keys()]).toEqual([]);
    expect(ann.keychain.size).toBe(0);
    expect(annsDevice(c)).toBeUndefined();
    expect(c.backups.has(ANN)).toBe(true);
  });

  it("finishes in a later run what was cut short", async () => {
    const { ann, a } = await talking();
    const remove = ann.folder.remove;
    ann.folder.remove = async () => {
      throw new Error("busy");
    };
    await a.leaveMessages(ANN, "delete");
    ann.signedOut();
    ann.folder.remove = remove;
    await ann.restart().sweepMessages();
    expect(readable(ann)).toEqual([]);
    expect(isLocked(ann)).toBe(false);
  });

  it("offers the restore on Home until Not now", async () => {
    const { c, ann, a } = await talking();
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);
    await a.turnOnBackup(ann.viewer, "key");
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);
    const next = phone(c, ANN, 3);
    const n = next.start();
    await expect(n.offerRestoreOnHome(next.viewer)).resolves.toBe(true);
    await n.dismissRestoreOnHome(next.viewer);
    await expect(next.restart().offerRestoreOnHome(next.viewer)).resolves.toBe(false);
    next.online.value = false;
    await expect(next.restart().offerRestoreOnHome(next.viewer)).resolves.toBe(false);
  });
});

describe("the answers to the offers to restore, on a phone with no messages yet", () => {
  /** Ann's new phone, with a backup stored from her old one and no messages of its own. */
  async function newPhone() {
    const { c, ann, a } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const next = phone(c, ANN, 3);
    const n = next.start();
    await expect(n.offerRestoreOnHome(next.viewer)).resolves.toBe(true);
    return { next, n };
  }

  /** The ways a sign-in ends that delete an empty phone's files without losing a message. */
  const ends = {
    "a sign-out by hand": async (next: Phone, n: ReturnType<Phone["start"]>) => {
      await expect(n.signOutChoice(ANN)).resolves.toBe("none");
      await signOut(next, n);
    },
    "a sign-in that ended on its own with no passcode": async (next: Phone, n: ReturnType<Phone["start"]>) => {
      next.lock.passcode.value = "none";
      next.signedOut();
      await n.sweepMessages();
    },
  };

  it.each(Object.keys(ends) as (keyof typeof ends)[])("keeps Not now on Home after %s, each time", async (how) => {
    const { next, n } = await newPhone();
    await n.dismissRestoreOnHome(next.viewer);
    let messages = n;
    for (let time = 0; time < 2; time++) {
      await ends[how](next, messages);
      expect(readable(next)).toEqual([]);
      messages = next.restart();
      await messages.sweepMessages();
      next.signsIn();
      await expect(messages.offerRestoreOnHome(next.viewer)).resolves.toBe(false);
      // Not now on Home says nothing about the offer in Messages.
      await expect(messages.backupPrompt(next.viewer)).resolves.toMatch(/restore/);
    }
  });

  it.each(Object.keys(ends) as (keyof typeof ends)[])("keeps Start fresh after %s", async (how) => {
    const { next, n } = await newPhone();
    await n.startFresh(next.viewer);
    await ends[how](next, n);
    next.signsIn();
    const messages = next.restart();
    await expect(messages.offerRestoreOnHome(next.viewer)).resolves.toBe(false);
    await expect(messages.backupPrompt(next.viewer)).resolves.not.toMatch(/restore/);
  });

  it("keeps Not now when the person signs out again before Messages is set up", async () => {
    const { next, n } = await newPhone();
    await n.dismissRestoreOnHome(next.viewer);
    await signOut(next, n);
    next.signsIn();
    await signOut(next, n);
    next.signsIn();
    await expect(n.offerRestoreOnHome(next.viewer)).resolves.toBe(false);
  });

  it("offers once more after the person chose to delete", async () => {
    const { next, n } = await newPhone();
    await n.dismissRestoreOnHome(next.viewer);
    await signOut(next, n, "delete");
    next.signsIn();
    await expect(n.offerRestoreOnHome(next.viewer)).resolves.toBe(true);
  });
});

describe("someone else on the same phone", () => {
  /** Ben's Messages on `folder`'s phone: the app process Ann used, or a phone nobody used. */
  function bensApp(c: Awaited<ReturnType<typeof talking>>["c"], on: Phone, passkeys: Passkeys | null = null) {
    on.signsIn(BEN);
    const own = c.serverFor(BEN).server;
    const viewer = { ...on.viewer, userId: BEN, firstName: "Ben", lastName: "Ortiz" } as Viewer;
    let ids = 0;
    const deps: MessagesDeps = {
      server: own,
      mls: on.mls,
      folder: on.folder,
      passkeys,
      lock: on.lock.native,
      saved: async () => on.saved.value,
      signInState: async () => "ended",
      dismissNotifications: async () => void (on.shown.value = []),
      url: "https://two42.test",
      foreground: { active: () => true, listen: () => () => undefined },
      newId: () => `00000007-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
      now: () => on.clock.now,
    };
    return { viewer, messages: createMessages(deps) };
  }

  it("gets every answer a phone Ann never used gives, sees no prompt, and leaves her lock alone", async () => {
    const used = await talking();
    await signOut(used.ann, used.a);
    const clean = phone(used.c, ANN, 5);
    const sealed = used.ann.folder.files.get(`locks/${ANN}/sealed`);

    const answers = [];
    for (const on of [used.ann, clean]) {
      const { viewer, messages } = bensApp(used.c, on);
      await messages.sweepMessages();
      answers.push({
        lock: await messages.messagesLock(viewer),
        unlock: await messages.unlockMessages(viewer, true),
        setUp: await messages.setUpMessages(viewer),
        notices: await messages.messagesNotices(viewer),
        choice: await messages.signOutChoice(BEN),
        home: await messages.offerRestoreOnHome(viewer),
        backup: await messages.backupStatus(viewer),
        list: (await messages.conversations(viewer)).map((row) => [row.title, row.preview]),
      });
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0].lock).toBe("open");
    expect(used.ann.lock.prompts).toEqual([]);
    expect(used.ann.folder.files.get(`locks/${ANN}/sealed`)).toBe(sealed);
  });

  it("gets the same after signing in with a passkey, even with one of hers in the password app", async () => {
    const answers = [];
    for (const who of ["used", "clean"]) {
      const used = await talking();
      const f = fakePasskeys();
      used.ann.passkeys.value = f.passkeys();
      const a = used.ann.restart();
      await a.turnOnBackup(used.ann.viewer, "passkey");
      await signOut(used.ann, a);
      const on = who === "used" ? used.ann : phone(used.c, ANN, 5);
      const locks = () => [...used.ann.folder.files].filter(([name]) => name.startsWith(`locks/${ANN}`));
      const [sealed, backup] = [locks(), used.c.backups.get(ANN)];

      await f.passkeys().add();
      const bens = f.passkeys();
      await expect(bens.signIn()).resolves.toEqual({ ok: true });
      const { viewer, messages } = bensApp(used.c, on, bens);
      await messages.sweepMessages();
      await messages.restoreAfterSignIn(viewer);
      const db = { auth: { passkey: { delete: jest.fn() } }, rpc: jest.fn(async () => ({ data: true, error: null })) };
      const account = createPasskeyBackend(db as unknown as PasskeyDb, bens, messages, { url: "", key: "" });
      answers.push({
        lock: await messages.unlockMessages(viewer, false),
        backup: await messages.backupOnHere(viewer),
        offer: await account.claimOffer(viewer),
        asked: db.rpc.mock.calls,
        home: await messages.offerRestoreOnHome(viewer),
        notices: await messages.messagesNotices(viewer),
        choice: await messages.signOutChoice(BEN),
      });
      expect(used.ann.lock.prompts).toEqual([]);
      expect(f.native.usePasskey).not.toHaveBeenCalled();
      expect(locks()).toEqual(sealed);
      expect(used.c.backups.get(ANN)).toBe(backup);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]).toMatchObject({ lock: "open", backup: false, offer: true, home: false, choice: "none" });
  });

  it("locks what the first person's ended sign-in left when the second signs in", async () => {
    const { c, ann } = await talking();
    ann.restart();
    const { messages } = bensApp(c, ann);
    await messages.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(readable(ann)).toEqual([]);
  });
});

describe("signing in with a passkey while messages are locked here", () => {
  /** Ann, signed out with her messages locked and a backup her passkey opens. */
  async function lockedOut() {
    const world = await talking();
    const f = fakePasskeys();
    const passkeys = (world.ann.passkeys.value = f.passkeys());
    const a = world.ann.restart();
    const made = await a.turnOnBackup(world.ann.viewer, "passkey");
    if (!made.ok) throw new Error("not on");
    await signOut(world.ann, a);
    f.native.usePasskey.mockClear();
    const db = { auth: { passkey: { delete: jest.fn(async () => ({ error: null })) } }, rpc: jest.fn(async () => ({ data: true, error: null })) };
    const account = createPasskeyBackend(db as unknown as PasskeyDb, passkeys, a, { url: "", key: "" });
    const kept = () => ({
      lock: [...world.ann.folder.files].filter(([name]) => name.startsWith(`locks/${ANN}/`)),
      backup: world.c.backups.get(ANN),
      keyId: world.c.backupKeys.get(ANN),
      passkeys: world.c.backupPasskeys.get(ANN),
    });
    return { ...world, a, f, db, account, kept, key: made.key };
  }

  /** The passkey sheet, then what the member area does as it opens: the prompt, and the try to restore. */
  async function signIn({ ann, a, account }: Pick<Awaited<ReturnType<typeof lockedOut>>, "ann" | "a" | "account">) {
    await expect(account.signIn()).resolves.toEqual({ ok: true });
    ann.signsIn();
    const [lock] = await Promise.all([a.unlockMessages(ann.viewer, false), a.restoreAfterSignIn(ann.viewer)]);
    return lock;
  }

  it("asks for the passkey and then once for the lock, and restores nothing", async () => {
    const world = await lockedOut();
    const { ann, a, f, id, key } = world;
    const fetched = jest.spyOn(ann.server, "fetchBackup");
    await expect(signIn(world)).resolves.toBe("open");
    expect(f.native.signIn).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(ann.lock.prompts).toHaveLength(1);
    expect(fetched).not.toHaveBeenCalled();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    await expect(a.backupKey(ann.viewer)).resolves.toMatchObject({ ok: true, key });
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);
  });

  it("loses nothing when the passkey sheet is canceled", async () => {
    const world = await lockedOut();
    const { ann, a, f, account, kept, id } = world;
    const before = kept();
    f.behaves.next.push({ result: "declined" });
    await expect(account.signIn()).resolves.toEqual({ ok: false, why: "cancelled" });
    await a.sweepMessages();
    expect(kept().lock.map(([name]) => name)).toEqual(before.lock.map(([name]) => name));
    expect({ ...kept(), lock: null }).toEqual({ ...before, lock: null });
    expect(ann.lock.prompts).toEqual([]);
    await expect(signIn(world)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("loses nothing when the lock's prompt is canceled, and offers no restore and no passkey meanwhile", async () => {
    const world = await lockedOut();
    const { ann, a, f, db, account, kept, id } = world;
    const before = kept();
    ann.lock.answers.push("declined");
    await expect(signIn(world)).resolves.toBe("locked");
    expect(kept()).toEqual(before);
    expect(ann.passkeys.value!.takeSignIn()).toBeNull();
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe("locked");
    await expect(account.claimOffer(ann.viewer)).resolves.toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(ann.lock.prompts).toHaveLength(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();

    await expect(a.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(true);
    await expect(account.claimOffer(ann.viewer)).resolves.toBe(true);
  });

  it("deletes a passkey without touching the locked messages or the backup, signed in or out", async () => {
    const world = await lockedOut();
    const { ann, a, f, db, account, kept, id, key } = world;
    ann.lock.answers.push("declined");
    await signIn(world);
    const before = kept();
    await expect(account.delete(f.registered)).resolves.toBe(true);
    f.registered.splice(0);
    expect(db.auth.passkey.delete).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual(before);

    await expect(a.unlockMessages(ann.viewer, true)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    await expect(a.backupKey(ann.viewer)).resolves.toMatchObject({ ok: true, key });
    await signOut(ann, a);
    // The password app still has it, so it can still be offered; it just signs nobody in.
    await expect(account.signIn()).resolves.toEqual({ ok: false, why: "deleted" });
    expect(isLocked(ann)).toBe(true);
    ann.signsIn();
    await expect(a.unlockMessages(ann.viewer, false)).resolves.toBe("open");
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
  });

  it("adds a passkey that opens no backup while they are locked, and says so; once open, the next one does", async () => {
    const world = await lockedOut();
    const { ann, a, f, account, kept } = world;
    ann.lock.answers.push("declined");
    await signIn(world);
    const before = kept();
    // As if the first passkey were gone from the password app, which then makes another.
    f.kept.clear();
    await expect(account.add(ann.viewer)).resolves.toEqual({ ok: true, opensBackup: false });
    expect(kept()).toEqual(before);
    await a.unlockMessages(ann.viewer, true);
    f.kept.clear();
    await expect(account.add(ann.viewer)).resolves.toEqual({ ok: true, opensBackup: true });
    expect(kept().passkeys).toHaveLength(2);
  });

  it("restores the backup with the same passkey when the lock can no longer be opened", async () => {
    const world = await lockedOut();
    const { ann, a, f, id } = world;
    ann.lock.removePasscode();
    ann.lock.passcode.value = "set";
    await expect(signIn(world)).resolves.toBe("open");
    expect(ann.lock.prompts).toEqual([]);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(textsIn(ann, id)).toEqual(["Hello Ann"]);
    await expect(a.backupStatus(ann.viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    await expect(a.offerRestoreOnHome(ann.viewer)).resolves.toBe(false);
  });

  it("doesn't take a backup that can't be checked for none: the offer isn't used up, and an added passkey says it opens none", async () => {
    const world = await lockedOut();
    const { ann, a, f, db, account } = world;
    ann.lock.answers.push("declined");
    await signIn(world);
    const checked = jest.spyOn(ann.server, "storedBackup").mockResolvedValue(null);
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe("locked");
    expect(checked).toHaveBeenCalled();
    await expect(account.claimOffer(ann.viewer)).resolves.toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
    f.kept.clear();
    await expect(account.add(ann.viewer)).resolves.toEqual({ ok: true, opensBackup: false });
  });

  it("knows there is no backup to open when none is stored", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.signsIn();
    await expect(a.backupOnHere(ann.viewer)).resolves.toBe(false);
  });
});

describe("notifications while signed out", () => {
  it("takes the extension's key and person away before anything slow, when signing out and when a sign-in ended", async () => {
    const { ann } = await talking();
    const steps: string[] = [];
    const share: MessageShare = {
      open: async (id) => void steps.push(`open ${shareKeyName(id)}`),
      names: async () => undefined,
      forget: async () => void steps.push("forget"),
      clear: async () => void steps.push("clear"),
    };
    const lock = ann.lock.native.lock;
    ann.lock.native.lock = async (...args) => {
      steps.push("lock");
      return lock(...args);
    };
    ann.signedOut();
    ann.restart();
    const deps: MessagesDeps = {
      server: ann.server,
      mls: ann.mls,
      folder: ann.folder,
      passkeys: null,
      lock: ann.lock.native,
      saved: async () => ann.saved.value,
      signInState: async () => "ended",
      url: "https://two42.test",
      foreground: { active: () => true, listen: () => () => undefined },
      newId: () => ANN,
      share,
      dismissNotifications: async () => void steps.push("dismiss"),
    };
    await createMessages(deps).sweepMessages();
    expect(steps).toEqual(["clear", "dismiss", "forget", "dismiss", "lock"]);
  });

  const shows = (on: Phone) => void (on.shown.value = ["Ben: Hello Ann"]);

  it.each(["keep", "delete"] as const)("clears the ones already on the phone at a sign-out by hand (%s)", async (how) => {
    const { ann, a } = await talking();
    shows(ann);
    await a.leaveMessages(ANN, how);
    expect(ann.shown.value).toEqual([]);
  });

  it("clears them with a deleted account", async () => {
    const { ann, a } = await talking();
    shows(ann);
    await a.forgetMessages(ANN);
    expect(ann.shown.value).toEqual([]);
  });

  it("clears them when the app runs and finds nobody signed in, with the messages already locked too", async () => {
    const { ann } = await talking();
    shows(ann);
    ann.signedOut();
    const next = ann.restart();
    await next.sweepMessages();
    expect(ann.shown.value).toEqual([]);
    shows(ann);
    await next.sweepMessages();
    expect(ann.shown.value).toEqual([]);
  });

  it("leaves them for the person signed in, and for the next one once the first one's messages are locked", async () => {
    const { ann, a } = await talking();
    shows(ann);
    await a.sweepMessages();
    expect(ann.shown.value).toEqual(["Ben: Hello Ann"]);
    // Someone else signs in before any run saw the first sign-in gone.
    ann.signsIn(BEN);
    const next = ann.restart();
    await next.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(ann.shown.value).toEqual([]);
    ann.shown.value = ["Ann: Hello Ben"];
    await next.sweepMessages();
    expect(ann.shown.value).toEqual(["Ann: Hello Ben"]);
  });
});

describe("a new phone", () => {
  it("gets the next direct message and chat message, and names their notifications, before Messages is opened", async () => {
    const { c, b, ben, chat, direct, group, id } = await talking();
    const next = phone(c, ANN, 6);
    let told: { person: string; conversations: string[]; people: Record<string, string> } | null = null;
    next.share.value = {
      open: async () => undefined,
      names: async (person, conversations, people) => void (told = { person, conversations: conversations.map((x) => x.id), people }),
      forget: async () => undefined,
      clear: async () => undefined,
    };
    const messages = next.start();
    // All the app does at sign-in: no screen asks for the list or a conversation.
    const stop = messages.watchMessages(next.viewer, () => undefined);
    await settled();
    const stopBen = b.watchMessages(ben.viewer, () => undefined);
    await b.conversations(ben.viewer);
    await settled();
    direct.send("To your new phone", []);
    group.send("To everyone", []);
    await settled();
    expect(textsIn(next, id)).toContain("To your new phone");
    expect(textsIn(next, chat)).toContain("To everyone");
    expect(told).toMatchObject({ person: ANN, people: { [BEN]: "Ben Ortiz" } });
    expect(told!.conversations.sort()).toEqual([id, chat].sort());
    stop();
    stopBen();
  });
});

it("doesn't open Messages where the lock isn't built in", async () => {
  const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" } });
  const ann = phone(c, ANN, 1);
  const messages = createMessages({
    server: ann.server,
    mls: ann.mls,
    folder: ann.folder,
    passkeys: null,
    lock: null,
    dismissNotifications: async () => undefined,
    saved: async () => ann.saved.value,
    signInState: async () => "unclear",
    url: "https://two42.test",
    foreground: { active: () => true, listen: () => () => undefined },
    newId: () => ANN,
  });
  await expect(messages.setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
  messages.watchMessages(ann.viewer, () => undefined);
  await settled();
  expect(c.devices.size).toBe(0);
  expect(ann.folder.files.size).toBe(0);
  expect(ann.keychain.size).toBe(0);
});
