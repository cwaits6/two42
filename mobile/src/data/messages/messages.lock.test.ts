import { shareKeyName, type MessageShare } from "@/push/messageShare";
import type { Viewer } from "@/data/types";

import { backupKeyName } from "./backup";
import { storeKeyName } from "./device";
import { createMessages, type MessagesDeps } from "./index";
import { LOCK_DAYS_MS, OPEN_REASON } from "./lock";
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

  it("leaves no message, name, conversation id or key where an ordinary read of the files and the keychain finds it", async () => {
    const { ann, a, id, chat } = await talking();
    await a.turnOnBackup(ann.viewer, "key");
    const keys = [...ann.keychain.values()].map((bytes) => Buffer.from(bytes));
    await signOut(ann, a);
    const all = [...ann.folder.files].map(([name, text]) => `${name}\n${text}`).join("\n");
    for (const secret of ["Hello Ann", "Hello group", "Ben", id, chat, ...keys.flatMap((k) => [k.toString("base64"), k.toString("utf8")])]) {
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

  it("deletes a lock after 90 days when the app next runs, not before, and a clock set back doesn't extend it", async () => {
    const { ann, a } = await talking();
    await signOut(ann, a);
    ann.advance(LOCK_DAYS_MS - 1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(-30 * DAY);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    ann.advance(30 * DAY + 1);
    await a.sweepMessages();
    expect(isLocked(ann)).toBe(false);
    expect(readable(ann)).toEqual([]);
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

describe("someone else on the same phone", () => {
  /** Ben's Messages on `folder`'s phone: the app process Ann used, or a phone nobody used. */
  function bensApp(c: Awaited<ReturnType<typeof talking>>["c"], on: Phone) {
    on.signsIn(BEN);
    const own = c.serverFor(BEN).server;
    const viewer = { ...on.viewer, userId: BEN, firstName: "Ben", lastName: "Ortiz" } as Viewer;
    let ids = 0;
    const deps: MessagesDeps = {
      server: own,
      mls: on.mls,
      folder: on.folder,
      passkeys: null,
      lock: on.lock.native,
      saved: async () => on.saved.value,
      signInState: async () => "ended",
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

  it("locks what the first person's ended sign-in left when the second signs in", async () => {
    const { c, ann } = await talking();
    ann.restart();
    const { messages } = bensApp(c, ann);
    await messages.sweepMessages();
    expect(isLocked(ann)).toBe(true);
    expect(readable(ann)).toEqual([]);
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
    };
    await createMessages(deps).sweepMessages();
    expect(steps).toEqual(["clear", "forget", "lock"]);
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
