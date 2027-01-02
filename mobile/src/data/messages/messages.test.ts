import { logError, logWarn } from "@/log";

import { KEY_PACKAGE_BATCH, storeKeyName } from "./device";
import { fakeChurch, lockDeps, phone, settled } from "./testWorld";
import { DELETED_MEMBER, REMOVED_BY_CHURCH } from "./types";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";

const church = () =>
  fakeChurch({
    [ANN]: { first: "Ann", last: "Lee" },
    [BEN]: { first: "Ben", last: "Ortiz" },
    [CAT]: { first: "Cat", last: "Moss" },
  });

/** Two phones with Messages set up, in one direct message that has its first message. */
async function talking() {
  const c = church();
  const ann = phone(c, ANN, 1);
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
  return { c, ann, ben, a, b, id, annSide, benSide };
}

const rowsOf = (c: ReturnType<typeof church>, id: string) => c.conversations.get(id)!.rows;

describe("first open", () => {
  it("waits for a sign-out's cleanup before setting up again as the same person", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const left = a.leaveMessages(ANN, "delete").then(() => ann.signsIn());
    const remove = ann.server.removeDevice;
    let again: ReturnType<typeof a.setUpMessages> | null = null;
    // Set up again while the sign-out is still deleting.
    ann.server.removeDevice = (...args) => {
      ann.signsIn();
      again ??= a.setUpMessages(ann.viewer);
      return remove(...args);
    };
    await left;
    await expect(again).resolves.toEqual({ ok: true });
    const devices = [...c.devices.values()].filter((d) => d.profileId === ANN);
    expect(devices).toHaveLength(1);
    expect(ann.keychain.has(storeKeyName(ANN))).toBe(true);
    expect(JSON.parse(ann.folder.files.get(`${ANN}/device.json`)!)).toEqual({ deviceId: [...c.devices.keys()].at(-1), registered: true });
  });

  it("makes this phone's device, registers it and uploads a batch of key packages", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    await expect(ann.start().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    const [[deviceId, device]] = [...c.devices];
    expect(device.profileId).toBe(ANN);
    expect(device.packages).toHaveLength(KEY_PACKAGE_BATCH);
    expect(ann.keychain.has(storeKeyName(ANN))).toBe(true);
    expect(JSON.parse(ann.folder.files.get(`${ANN}/device.json`)!)).toEqual({ deviceId, registered: true });
  });

  it("opens the same device on the next launch, and tops up key packages only when few are left", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    await ann.start().setUpMessages(ann.viewer);
    await ann.restart().setUpMessages(ann.viewer);
    expect(c.devices.size).toBe(1);
    const [device] = [...c.devices.values()];
    expect(device.packages).toHaveLength(KEY_PACKAGE_BATCH);

    device.packages.splice(0, 40);
    await ann.restart().setUpMessages(ann.viewer);
    expect(device.packages).toHaveLength(KEY_PACKAGE_BATCH);
  });

  it("retires a registered device whose store is gone, and registers a new one", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    await ann.start().setUpMessages(ann.viewer);
    const [first] = [...c.devices.keys()];
    const record = `${ANN}/device.json`;
    for (const name of [...ann.folder.files.keys()]) if (name.startsWith(`${ANN}/`) && name !== record) ann.folder.files.delete(name);
    ann.stores.clear();
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.devices.has(first)).toBe(false);
    expect([...c.devices.values()].filter((d) => d.profileId === ANN)).toHaveLength(1);
  });

  it("stops a setup whose person is no longer the one signed in, before it registers anything", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    ann.signedInAs.value = BEN;
    await expect(ann.start().setUpMessages(ann.viewer)).resolves.not.toEqual({ ok: true });
    expect(c.devices.size).toBe(0);
  });

  it("registers as a new device when a reinstalled app finds a key and no files", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    await ann.start().setUpMessages(ann.viewer);
    const [first] = [...c.devices.keys()];
    ann.folder.files.clear();
    ann.stores.clear();
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect([...c.devices.keys()].filter((id) => id !== first)).toHaveLength(1);
  });

  it("says so, and can be tried again, when the server can't be reached", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    ann.online.value = false;
    const messages = ann.start();
    await expect(messages.setUpMessages(ann.viewer)).resolves.toEqual({ ok: false, message: expect.stringContaining("Couldn’t set up Messages") });
    ann.online.value = true;
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.devices.size).toBe(1);
  });

  it("isn't available where the encryption module or the folder isn't built in", async () => {
    const c = church();
    const { createMessages } = jest.requireActual<typeof import("./index")>("./index");
    const ann = phone(c, ANN, 1);
    const messages = createMessages({
      server: c.serverFor(ANN).server,
      mls: null,
      folder: null,
      passkeys: null,
      ...lockDeps(ann.folder, ann.stores, () => ann.saved.value),
      foreground: { active: () => true, listen: () => () => undefined },
      newId: () => ANN,
    });
    await expect(messages.setUpMessages(ann.viewer)).resolves.toEqual({ ok: false, message: "Messages isn’t available on this phone yet." });
  });
});

describe("a direct message", () => {
  it("arrives on the other phone, and the server's rows are a commit, a welcome and ciphertext", async () => {
    const { c, id, annSide, benSide } = await talking();
    expect(annSide.get().messages.map((m) => [m.text, m.status, m.mine])).toEqual([["Hello Ben", "sent", true]]);
    expect(benSide.get().messages.map((m) => [m.text, m.mine])).toEqual([["Hello Ben", false]]);
    expect(benSide.get().title).toBe("Ann Lee");
    expect(rowsOf(c, id).map((r) => r.type)).toEqual(["commit", "welcome", "application"]);
    for (const row of rowsOf(c, id)) expect(new TextDecoder().decode(row.bytes)).not.toContain("Hello Ben");
  });

  it("goes both ways, live, with no second commit", async () => {
    const { c, a, b, ann, ben, id, annSide, benSide } = await talking();
    const stopA = a.watchMessages(ann.viewer, () => undefined);
    const stopB = b.watchMessages(ben.viewer, () => undefined);
    benSide.send("Hi Ann", []);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Hi Ann"]);
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    stopA();
    stopB();
  });

  it("lists newest first with a one-line preview and an unread count worked out on the phone", async () => {
    const { a, b, ann, ben, annSide } = await talking();
    annSide.send("Are you there?", []);
    await settled();
    const [row] = await b.conversations(ben.viewer);
    expect(row).toMatchObject({ title: "Ann Lee", preview: "Are you there?", unread: 2, notJoinedFor: null });
    const [own] = await a.conversations(ann.viewer);
    expect(own).toMatchObject({ title: "Ben Ortiz", preview: "You: Are you there?", unread: 0 });
  });

  it("opens at the first unread message, and reading clears the count and tells the other person once", async () => {
    const { c, a, b, ann, ben, id, annSide } = await talking();
    const stop = a.watchMessages(ann.viewer, () => undefined);
    const again = await b.openConversation(ben.viewer, id);
    expect(again.get().firstUnreadId).toBe(again.get().messages[0].id);
    again.markRead();
    again.markRead();
    await settled();
    expect(again.get().firstUnreadId).toBeNull();
    expect((await b.conversations(ben.viewer))[0].unread).toBe(0);
    // Seen is one more ciphertext row, and only one.
    expect(rowsOf(c, id).map((r) => r.type)).toEqual(["commit", "welcome", "application", "application"]);
    expect(annSide.get().seenId).toBe(annSide.get().messages[0].id);
    stop();
  });

  it("is not listed for the person who opened it and wrote nothing", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await a.startDirect(ann.viewer, BEN);
    await expect(a.conversations(ann.viewer)).resolves.toEqual([]);
  });

  it("refuses someone who can't be messaged, in the app's own words", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await expect(a.startDirect(ann.viewer, "d0000000-0000-4000-8000-000000000009")).resolves.toEqual({
      ok: false,
      message: "That person can’t be messaged.",
    });
  });
});

describe("someone whose phone has not set up Messages", () => {
  it("holds the message on the sender's phone as waiting, and stores nothing on the server", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const side = await a.openConversation(ann.viewer, started.conversationId);
    side.send("Welcome to the group!", []);
    await settled();
    expect(side.get().messages.map((m) => m.status)).toEqual(["waiting"]);
    expect(side.get().waitingFor).toBe("Ben");
    expect(rowsOf(c, started.conversationId)).toEqual([]);
    expect((await a.conversations(ann.viewer))[0]).toMatchObject({ preview: "You: Welcome to the group!", notJoinedFor: null });
  });

  it.each(["waiting", "failed"] as const)("reads the list again once, not forever, while the message is %s", async (status) => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const side = await a.openConversation(ann.viewer, started.conversationId);
    if (status === "failed") {
      const ben = phone(c, BEN, 2);
      await ben.start().setUpMessages(ben.viewer);
      jest.spyOn(ann.mls, "encrypt").mockRejectedValue(new Error("broken"));
    }
    let reads = 0;
    // The Messages tab reads the list at every change. Capped, so a loop fails here instead of hanging.
    const stop = a.watchMessages(ann.viewer, () => {
      reads += 1;
      if (reads < 50) void a.conversations(ann.viewer).catch(() => undefined);
    });
    side.send("Welcome!", []);
    for (let i = 0; i < 10; i += 1) await settled();
    expect(side.get().messages.map((m) => m.status)).toEqual([status]);
    expect(reads).toBeLessThan(5);
    stop();
  });

  it("shows the other person the conversation, waiting on the sender's next visit", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    (await a.openConversation(ann.viewer, started.conversationId)).send("Welcome!", []);
    await settled();

    const b = ben.start();
    await b.setUpMessages(ben.viewer);
    const [row] = await b.conversations(ben.viewer);
    expect(row).toMatchObject({ title: "Ann Lee", preview: null, notJoinedFor: "Ann", unread: 0 });
    const side = await b.openConversation(ben.viewer, started.conversationId);
    expect(side.get()).toMatchObject({ notJoinedFor: "Ann", messages: [], joinedLate: false });
  });

  it("sends the first time the sender's app is in front after the other phone has joined", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const side = await a.openConversation(ann.viewer, id);
    side.send("One", []);
    side.send("Two", []);
    await settled();
    ann.setActive(false);
    const stop = a.watchMessages(ann.viewer, () => undefined);

    const b = ben.start();
    await b.setUpMessages(ben.viewer);
    await settled();
    expect(rowsOf(c, id)).toEqual([]);

    ann.setActive(true);
    await settled();
    expect(side.get().messages.map((m) => [m.text, m.status])).toEqual([["One", "sent"], ["Two", "sent"]]);
    expect(side.get().waitingFor).toBeNull();
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["One", "Two"]);
    expect(benSide.get()).toMatchObject({ notJoinedFor: null, joinedLate: false });
    stop();
  });

  it("lets the other person write first instead, and then sends what was waiting", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const side = await a.openConversation(ann.viewer, id);
    side.send("From Ann", []);
    await settled();
    const stop = a.watchMessages(ann.viewer, () => undefined);

    const b = ben.start();
    await b.setUpMessages(ben.viewer);
    const benSide = await b.openConversation(ben.viewer, id);
    benSide.send("From Ben", []);
    await settled();
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    expect(side.get().messages.map((m) => [m.text, m.status]).sort()).toEqual([["From Ann", "sent"], ["From Ben", "sent"]]);
    await b.conversations(ben.viewer);
    await settled();
    expect(benSide.get().messages.map((m) => m.text).sort()).toEqual(["From Ann", "From Ben"]);
    stop();
  });
});

describe("two phones that both make the first commit", () => {
  it("keeps the one the server stored; the other phone takes its change back, joins and sends", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const annSide = await a.openConversation(ann.viewer, id);
    const benSide = await b.openConversation(ben.viewer, id);
    annSide.send("From Ann", []);
    benSide.send("From Ben", []);
    await settled();
    expect(benSide.get().messages.map((m) => [m.text, m.status])).toContainEqual(["From Ben", "sent"]);
    await a.conversations(ann.viewer);
    await b.conversations(ben.viewer);
    await settled();

    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    expect(c.conversations.get(id)!.epoch).toBe(1);
    expect(annSide.get().messages.map((m) => [m.text, m.status]).sort()).toEqual([["From Ann", "sent"], ["From Ben", "sent"]]);
    expect(benSide.get().messages.map((m) => [m.text, m.status]).sort()).toEqual([["From Ann", "sent"], ["From Ben", "sent"]]);
  });
});

describe("a conversation opened again", () => {
  it("shows at once what the phone caught up on while it was closed, and listens again", async () => {
    const { annSide, benSide, b, ben } = await talking();
    const seen = jest.fn();
    benSide.subscribe(seen);
    benSide.close();
    seen.mockClear();
    annSide.send("While it was closed", []);
    await settled();
    await b.conversations(ben.viewer);
    await settled();
    expect(seen).not.toHaveBeenCalled();
    const resumed = benSide.resume();
    // Before anything is asked of the server.
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "While it was closed"]);
    expect(benSide.get().firstUnreadId).toBe(benSide.get().messages.find((m) => !m.mine)!.id);
    await resumed;
    annSide.send("Live again", []);
    await settled();
    await b.conversations(ben.viewer);
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "While it was closed", "Live again"]);
  });

  it("says it is catching up until what came while the app was in the background is here, and where it starts", async () => {
    const { annSide, benSide } = await talking();
    benSide.markRead();
    await settled();
    benSide.close();
    annSide.send("In the background", []);
    await settled();
    const resumed = benSide.resume();
    expect(benSide.get()).toMatchObject({ catchingUp: true, firstUnreadId: null });
    await resumed;
    const view = benSide.get();
    expect(view.messages.map((m) => m.text)).toEqual(["Hello Ben", "In the background"]);
    expect(view).toMatchObject({ catchingUp: false, firstUnreadId: view.messages[1].id });
  });

  it("stops catching up when the server can't be asked", async () => {
    const { ben, benSide } = await talking();
    benSide.close();
    ben.online.value = false;
    await benSide.resume().catch(() => undefined);
    expect(benSide.get().catchingUp).toBe(false);
  });

  it("keeps what is shown with no connection, and is refused once the viewer isn't in it", async () => {
    const { c, benSide, ben, b, id } = await talking();
    benSide.close();
    ben.online.value = false;
    await expect(benSide.resume()).rejects.toMatchObject({ refused: false });
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben"]);
    ben.online.value = true;
    benSide.close();
    c.conversations.delete(id);
    await expect(benSide.resume()).rejects.toMatchObject({ refused: true });
    await b.forgetMessages(BEN);
    await expect(benSide.resume()).rejects.toMatchObject({ refused: true });
  });
});

describe("a send that doesn't reach the server", () => {
  it("shows Not sent, and a retry stores it once", async () => {
    const { c, ann, id, annSide, benSide, b, ben } = await talking();
    ann.online.value = false;
    annSide.send("In the tunnel", []);
    await settled();
    expect(annSide.get().messages.map((m) => m.status)).toEqual(["sent", "failed"]);
    const failed = annSide.get().messages[1].id;

    ann.online.value = true;
    annSide.retry(failed);
    annSide.retry(failed);
    await settled();
    expect(annSide.get().messages.map((m) => m.status)).toEqual(["sent", "sent"]);
    expect(rowsOf(c, id).filter((r) => r.id === failed)).toHaveLength(1);
    await b.conversations(ben.viewer);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "In the tunnel"]);
  });

  it("shows the message at once while a typing notice still waits on a slow connection", async () => {
    const { ann, annSide } = await talking();
    let answer = () => undefined as void;
    ann.hold.value = new Promise((resolve) => (answer = resolve));
    ann.advance(6000);
    annSide.typing();
    annSide.send("Still there?", []);
    await settled();
    expect(annSide.get().messages.map((m) => [m.text, m.status])).toEqual([
      ["Hello Ben", "sent"],
      ["Still there?", "sending"],
    ]);
    ann.hold.value = null;
    answer();
    await settled();
    expect(annSide.get().messages[1].status).toBe("sent");
  });

  it("stores it once when the first send landed and only its answer was lost", async () => {
    const { c, ann, id, annSide } = await talking();
    ann.loseNextAnswer.value = true;
    annSide.send("Did this go?", []);
    await settled();
    const message = annSide.get().messages[1];
    const before = rowsOf(c, id).length;
    if (message.status === "failed") annSide.retry(message.id);
    await settled();
    expect(annSide.get().messages[1].status).toBe("sent");
    expect(rowsOf(c, id)).toHaveLength(before);
    expect(rowsOf(c, id).filter((r) => r.id === message.id)).toHaveLength(1);
  });

  it("keeps the order: a later message waits behind the failed one", async () => {
    const { ann, annSide } = await talking();
    ann.online.value = false;
    annSide.send("First", []);
    annSide.send("Second", []);
    await settled();
    expect(annSide.get().messages.slice(1).map((m) => m.status)).toEqual(["failed", "failed"]);
    ann.online.value = true;
    annSide.retry(annSide.get().messages[1].id);
    await settled();
    expect(annSide.get().messages.map((m) => [m.text, m.status])).toEqual([
      ["Hello Ben", "sent"],
      ["First", "sent"],
      ["Second", "sent"],
    ]);
  });

  it("holds a message written after a failed one until the retry, so the two arrive in order", async () => {
    const { c, ann, id, annSide } = await talking();
    ann.online.value = false;
    annSide.send("First", []);
    await settled();
    ann.online.value = true;
    annSide.send("Second", []);
    await settled();
    expect(annSide.get().messages.slice(1).map((m) => [m.text, m.status])).toEqual([
      ["First", "failed"],
      ["Second", "failed"],
    ]);
    annSide.retry(annSide.get().messages[1].id);
    await settled();
    const [first, second] = annSide.get().messages.slice(1).map((m) => m.id);
    const stored = rowsOf(c, id).map((r) => r.id);
    expect(stored.indexOf(first)).toBeLessThan(stored.indexOf(second));
  });

  it("edits a message still waiting on its answer as a change the other phone gets", async () => {
    const { b, ben, ann, annSide, benSide } = await talking();
    let answer = () => undefined as void;
    ann.hold.value = new Promise((resolve) => (answer = resolve));
    annSide.send("Draft", []);
    await settled();
    const message = annSide.get().messages[1];
    expect(message.status).toBe("sending");
    const edited = annSide.edit(message.id, "Final", []);
    ann.hold.value = null;
    answer();
    await expect(edited).resolves.toEqual({ ok: true });
    await b.conversations(ben.viewer);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Final"]);
  });
});

describe("what travels as ciphertext and nothing else", () => {
  it("takes a reaction named after something every object has, and keeps it as a plain reaction", async () => {
    const { a, b, ann, ben, annSide, benSide } = await talking();
    const stopA = a.watchMessages(ann.viewer, () => undefined);
    const stopB = b.watchMessages(ben.viewer, () => undefined);
    const first = annSide.get().messages[0].id;
    await expect(benSide.react(first, "constructor")).resolves.toEqual({ ok: true });
    await expect(benSide.react(first, "__proto__")).resolves.toEqual({ ok: true });
    await settled();
    expect(annSide.get().messages[0].reactions.map((r) => [r.emoji, r.count])).toEqual([
      ["constructor", 1],
      ["__proto__", 1],
    ]);
    stopA();
    stopB();
  });

  it("carries reactions, edits, deletes and mentions as application rows the server can't tell apart", async () => {
    const { c, a, b, ann, ben, id, annSide, benSide } = await talking();
    const stopA = a.watchMessages(ann.viewer, () => undefined);
    const stopB = b.watchMessages(ben.viewer, () => undefined);
    const first = annSide.get().messages[0].id;

    await expect(benSide.react(first, "👍")).resolves.toEqual({ ok: true });
    await settled();
    expect(annSide.get().messages[0].reactions).toEqual([{ emoji: "👍", count: 1, mine: false, names: ["Ben Ortiz"] }]);
    expect(benSide.get().messages[0].reactions).toEqual([{ emoji: "👍", count: 1, mine: true, names: ["You"] }]);
    await benSide.react(first, "👍");
    await settled();
    expect(annSide.get().messages[0].reactions).toEqual([]);

    benSide.send("@Ann Lee can you bring chairs?", [ANN]);
    await settled();
    expect(annSide.get().messages[1]).toMatchObject({ mentions: [ANN], mine: false });

    await expect(annSide.edit(first, "Hello Ben!", [])).resolves.toEqual({ ok: true });
    await settled();
    expect(benSide.get().messages[0]).toMatchObject({ text: "Hello Ben!", edited: true });
    await expect(benSide.edit(first, "Not mine", [])).resolves.toMatchObject({ ok: false });

    await expect(annSide.remove(first)).resolves.toEqual({ ok: true });
    await settled();
    expect(benSide.get().messages[0]).toMatchObject({ text: "", deleted: true });

    const types = rowsOf(c, id).map((r) => r.type);
    expect(types.filter((t) => t !== "application")).toEqual(["commit", "welcome"]);
    for (const row of rowsOf(c, id)) {
      const stored = new TextDecoder().decode(row.bytes);
      expect(stored).not.toContain("👍");
      expect(stored).not.toContain("chairs");
      expect(stored).not.toContain(ANN.slice(0, 8) + "-0000-4000-8000-000000000001\",\"k");
    }
    stopA();
    stopB();
  });

  it("sends Typing… at most once every few seconds, and shows it until a message or a few seconds pass", async () => {
    const { c, a, ann, ben, id, annSide, benSide } = await talking();
    const stop = a.watchMessages(ann.viewer, () => undefined);
    const before = rowsOf(c, id).length;
    benSide.typing();
    benSide.typing();
    benSide.typing();
    await settled();
    expect(rowsOf(c, id)).toHaveLength(before + 1);
    expect(annSide.get().typing).toEqual(["Ben"]);

    ben.advance(6000);
    benSide.typing();
    await settled();
    expect(rowsOf(c, id)).toHaveLength(before + 2);

    ann.advance(60_000);
    expect(annSide.get().typing).toEqual([]);
    stop();
  });
});

describe("a chat", () => {
  async function chat() {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const cat = phone(c, CAT, 3);
    const a = ann.start();
    const b = ben.start();
    const k = cat.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    await k.setUpMessages(cat.viewer);
    const started = await a.startChat(ann.viewer, [BEN, CAT], "  Meal train ");
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const annSide = await a.openConversation(ann.viewer, id);
    annSide.send("Who has Tuesday?", []);
    await settled();
    return { c, ann, ben, cat, a, b, k, id, annSide };
  }

  it("has a name the server never sees, sent encrypted with the first message", async () => {
    const { c, b, ben, id, annSide } = await chat();
    expect(annSide.get()).toMatchObject({ kind: "chat", title: "Meal train", name: "Meal train" });
    const [row] = await b.conversations(ben.viewer);
    expect(row).toMatchObject({ kind: "chat", title: "Meal train", preview: "Who has Tuesday?" });
    expect(row.people.map((p) => p.firstName).sort()).toEqual(["Ann", "Cat"]);
    for (const r of rowsOf(c, id)) expect(new TextDecoder().decode(r.bytes)).not.toContain("Meal train");
  });

  it("is titled with its people's first names when nobody named it", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startChat(ann.viewer, [BEN, CAT], "");
    if (!started.ok) throw new Error("not started");
    expect((await a.openConversation(ann.viewer, started.conversationId)).get().title).toBe("Ben, Cat");
    await expect(a.startChat(ann.viewer, [], "Empty")).resolves.toEqual({ ok: false, message: "Choose at least one person." });
  });

  it("shows someone whose account is gone as a deleted member", async () => {
    const { c, b, k, ben, cat, id } = await chat();
    const catSide = await k.openConversation(cat.viewer, id);
    await settled();
    catSide.send("I had Tuesday.", []);
    await settled();
    c.deleteAccount(CAT);
    c.conversations.get(id)!.members.delete(CAT);
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    await settled();
    const fromCat = benSide.get().messages.find((m) => m.text === "I had Tuesday.");
    expect(fromCat?.senderId).toBe(CAT);
    expect(benSide.get().people.map((p) => p.name)).toEqual(["Ann Lee"]);
    await b.conversations(ben.viewer);
    const reacted = await benSide.react(fromCat!.id, "🙏");
    expect(reacted).toEqual({ ok: true });
    expect(DELETED_MEMBER).toBe("Deleted member");
  });

  it("is left by deleting its file from the phone; the next phone in front commits the removal", async () => {
    const { c, a, b, ann, ben, id, annSide } = await chat();
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(ben.folder.files.has(`${BEN}/${id}.json`)).toBe(true);
    benSide.close();
    await expect(b.leaveChat(ben.viewer, id)).resolves.toEqual({ ok: true });
    expect(ben.folder.files.has(`${BEN}/${id}.json`)).toBe(false);
    await expect(b.conversations(ben.viewer)).resolves.toEqual([]);

    await a.conversations(ann.viewer);
    await settled();
    expect(c.conversations.get(id)!.pending).toEqual([]);
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(2);
    annSide.send("Still here", []);
    await settled();
    expect(annSide.get().messages[annSide.get().messages.length - 1].status).toBe("sent");
  });

  it("refuses to leave a direct message", async () => {
    const { b, ben, id } = await talking();
    await b.conversations(ben.viewer);
    await expect(b.leaveChat(ben.viewer, id)).resolves.toEqual({ ok: false, message: "Only a chat can be left." });
  });
});

describe("a phone that joins later", () => {
  it("is added by the next phone in front, and shows only what was sent after it joined", async () => {
    const { c, a, ann, id, annSide } = await talking();
    const second = phone(c, BEN, 4);
    const b2 = second.start();
    await b2.setUpMessages(second.viewer);
    expect(c.conversations.get(id)!.pending).toHaveLength(1);

    await a.conversations(ann.viewer);
    await settled();
    expect(c.conversations.get(id)!.pending).toEqual([]);
    annSide.send("After the second phone", []);
    await settled();

    const side = await b2.openConversation(second.viewer, id);
    await settled();
    expect(side.get().messages.map((m) => m.text)).toEqual(["After the second phone"]);
    expect(side.get().joinedLate).toBe(true);
  });

  it("is added when another member's app comes to the front, with no new message to carry it", async () => {
    const { c, a, ann, id } = await talking();
    await a.conversations(ann.viewer);
    await settled();
    const second = phone(c, BEN, 4);
    await second.start().setUpMessages(second.viewer);
    expect(c.conversations.get(id)!.pending).toHaveLength(1);
    const rows = rowsOf(c, id).length;

    const stop = a.watchMessages(ann.viewer, () => undefined);
    await settled();
    stop();
    expect(c.conversations.get(id)!.pending).toEqual([]);
    expect(rowsOf(c, id).slice(rows).map((r) => r.type)).toEqual(["commit", "welcome"]);
  });
});

describe("what the phone keeps", () => {
  it("keeps opened messages in one file per conversation, and reads them back after a restart with no server", async () => {
    const { ben, id } = await talking();
    expect([...ben.folder.files.keys()].sort()).toEqual([`${BEN}/${id}.json`, `${BEN}/device.json`, `${BEN}/device.store`, `locks/${BEN}.json`].sort());
    ben.online.value = false;
    const again = ben.restart();
    await again.setUpMessages(ben.viewer);
    ben.online.value = true;
    const side = await again.openConversation(ben.viewer, id);
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello Ben"]);
  });

  it("pages older messages from the phone", async () => {
    const { b, ben, id, annSide } = await talking();
    for (let i = 0; i < 60; i += 1) annSide.send(`Note ${i}`, []);
    await settled();
    await settled();
    await b.conversations(ben.viewer);
    const reading = await b.openConversation(ben.viewer, id);
    reading.markRead();
    await settled();
    reading.close();
    const side = await b.openConversation(ben.viewer, id);
    await settled();
    expect(side.get().firstUnreadId).toBeNull();
    expect(side.get().messages).toHaveLength(50);
    expect(side.get().hasOlder).toBe(true);
    await side.loadOlder();
    expect(side.get().messages).toHaveLength(61);
    expect(side.get().hasOlder).toBe(false);
    expect(side.get().messages[0].text).toBe("Hello Ben");
  });

  it("opens far enough back to show the first unread message when more than a page are unread", async () => {
    const { b, ben, id, annSide } = await talking();
    const first = await b.openConversation(ben.viewer, id);
    first.markRead();
    await settled();
    first.close();
    for (let i = 0; i < 60; i += 1) annSide.send(`Note ${i}`, []);
    await settled();
    await settled();
    await b.conversations(ben.viewer);
    const side = await b.openConversation(ben.viewer, id);
    await settled();
    const view = side.get();
    expect(view.firstUnreadId).not.toBeNull();
    const at = view.messages.findIndex((m) => m.id === view.firstUnreadId);
    expect(view.messages[at].text).toBe("Note 0");
    expect(at).toBeGreaterThan(0);
    expect(view.hasOlder).toBe(false);
  });

  it("merges its own first commit after a restart, when the server stored it and the answer was lost", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    ann.loseNextAnswer.value = true;
    (await a.openConversation(ann.viewer, id)).send("Before the restart", []);
    await settled();
    expect(c.conversations.get(id)!.epoch).toBe(1);

    const again = ann.restart();
    await again.setUpMessages(ann.viewer);
    await again.conversations(ann.viewer);
    await settled();
    const side = await again.openConversation(ann.viewer, id);
    await settled();
    expect(side.get().messages.map((m) => [m.text, m.status])).toEqual([["Before the restart", "sent"]]);
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Before the restart"]);
  });

  it("deletes every message, the store's key and the device when that is chosen at sign-out", async () => {
    const { c, b, ben } = await talking();
    const [deviceId] = [...c.devices].filter(([, d]) => d.profileId === BEN).map(([id]) => id);
    await b.leaveMessages(BEN, "delete");
    expect([...ben.folder.files.keys()]).toEqual([]);
    expect(ben.keychain.has(storeKeyName(BEN))).toBe(false);
    expect(c.devices.has(deviceId)).toBe(false);
  });

  it("writes nothing back to the phone when a send still waiting on the network finishes after sign-out", async () => {
    const { ann, a, annSide } = await talking();
    let answer = () => undefined as void;
    ann.hold.value = new Promise((resolve) => (answer = resolve));
    annSide.send("Sent while signing out", []);
    await settled();
    await a.leaveMessages(ANN, "delete");
    ann.hold.value = null;
    answer();
    await settled();
    expect([...ann.folder.files.keys()]).toEqual([]);
  });

  it("deletes what a member left on the phone even when Messages was not opened this launch", async () => {
    const { ben } = await talking();
    const again = ben.restart();
    await again.leaveMessages(BEN, "delete");
    expect([...ben.folder.files.keys()]).toEqual([]);
    expect(ben.keychain.has(storeKeyName(BEN))).toBe(false);
  });

  it("deletes everything with the account, and asks the server nothing about a phone that went with it", async () => {
    const { b, ben } = await talking();
    const remove = jest.spyOn(ben.server, "removeDevice");
    await b.forgetMessages(BEN);
    expect([...ben.folder.files.keys()]).toEqual([]);
    expect([...ben.keychain.keys()]).toEqual([]);
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("a name the viewer can no longer see", () => {
  const hideBen = (c: ReturnType<typeof church>) => c.deleteAccount(BEN);

  it("goes from the list and the open conversation when the list is read again, and comes back", async () => {
    const { c, a, ann, annSide } = await talking();
    expect((await a.conversations(ann.viewer))[0].title).toBe("Ben Ortiz");
    hideBen(c);
    expect((await a.conversations(ann.viewer))[0].title).toBe(DELETED_MEMBER);
    expect(annSide.get().title).toBe(DELETED_MEMBER);
    c.setName(BEN, "Ben", "Ortiz");
    expect((await a.conversations(ann.viewer))[0].title).toBe("Ben Ortiz");
    expect(annSide.get().people.map((p) => p.name)).toEqual(["Ben Ortiz"]);
  });

  it("goes when the conversation is opened again, without the list", async () => {
    const { c, a, ann, id, annSide } = await talking();
    annSide.close();
    hideBen(c);
    const again = await a.openConversation(ann.viewer, id);
    await settled();
    expect(again.get().title).toBe(DELETED_MEMBER);
  });

  it("goes when the app comes back to the front, and the list is told", async () => {
    const { c, a, ann, annSide } = await talking();
    const changes = jest.fn();
    const stop = a.watchMessages(ann.viewer, changes);
    await settled();
    ann.setActive(false);
    hideBen(c);
    changes.mockClear();
    ann.setActive(true);
    await settled();
    expect(annSide.get().title).toBe(DELETED_MEMBER);
    expect(changes).toHaveBeenCalled();
    stop();
  });

  it("stays while names can't be read", async () => {
    const { c, a, ann, id, annSide } = await talking();
    annSide.close();
    hideBen(c);
    ann.online.value = false;
    const again = await a.openConversation(ann.viewer, id);
    await settled();
    expect(again.get().title).toBe("Ben Ortiz");
  });
});

describe("live delivery", () => {
  it("listens only while the app is in front, and catches up on return", async () => {
    const { c, a, ann, annSide, benSide } = await talking();
    const changes = jest.fn();
    const stop = a.watchMessages(ann.viewer, changes);
    await settled();
    expect(c.topics.get(ANN)?.size).toBe(1);

    ann.setActive(false);
    expect(c.topics.get(ANN)?.size).toBe(0);
    benSide.send("While you were away", []);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben"]);

    ann.setActive(true);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "While you were away"]);
    expect(changes).toHaveBeenCalled();
    stop();
    expect(c.topics.get(ANN)?.size).toBe(0);
  });
});

describe("a message a church admin removed", () => {
  it("is hidden on every phone in the conversation as soon as the server says so", async () => {
    const { c, a, b, ann, ben, id, annSide, benSide } = await talking();
    const stopA = a.watchMessages(ann.viewer, () => undefined);
    const stopB = b.watchMessages(ben.viewer, () => undefined);
    const first = annSide.get().messages[0].id;
    await benSide.react(first, "👍");
    await settled();

    c.churchRemoves(id, first);
    await settled();
    for (const side of [annSide, benSide]) {
      expect(side.get().messages[0]).toMatchObject({ text: "", removedByChurch: true, deleted: false, reactions: [] });
    }
    expect((await b.conversations(ben.viewer))[0].preview).toBe(REMOVED_BY_CHURCH);
    expect((await a.conversations(ann.viewer))[0].preview).toBe(REMOVED_BY_CHURCH);

    await expect(annSide.edit(first, "Hello again", [])).resolves.toMatchObject({ ok: false });
    await expect(annSide.remove(first)).resolves.toMatchObject({ ok: false });
    await expect(benSide.react(first, "👍")).resolves.toMatchObject({ ok: false });
    await settled();
    expect(benSide.get().messages[0]).toMatchObject({ text: "", removedByChurch: true, deleted: false, reactions: [] });
    stopA();
    stopB();
  });

  it("is hidden on a phone that was away, the next time it is in front, with no new message to carry it", async () => {
    const { c, a, ann, id, annSide, benSide } = await talking();
    const stop = a.watchMessages(ann.viewer, () => undefined);
    await settled();
    ann.setActive(false);
    c.churchRemoves(id, annSide.get().messages[0].id);
    await settled();
    expect(annSide.get().messages[0]).toMatchObject({ text: "Hello Ben", removedByChurch: false });

    ann.setActive(true);
    await settled();
    expect(annSide.get().messages[0]).toMatchObject({ text: "", removedByChurch: true });
    expect(benSide.get().messages[0].removedByChurch).toBe(false);
    stop();
  });

  it("stays hidden after a restart, when the removed messages can't be read again", async () => {
    const { c, a, ann, id, annSide } = await talking();
    const stop = a.watchMessages(ann.viewer, () => undefined);
    c.churchRemoves(id, annSide.get().messages[0].id);
    await settled();
    stop();
    ann.server.removals = async () => null;
    const again = await ann.restart().openConversation(ann.viewer, id);
    await settled();
    expect(again.get().messages[0]).toMatchObject({ text: "", removedByChurch: true });
  });

  it("is left as it is while the removed messages can't be read, and hidden once they can", async () => {
    const { c, ann, id, annSide, benSide } = await talking();
    const read = ann.server.removals;
    ann.server.removals = async () => null;
    c.churchRemoves(id, annSide.get().messages[0].id, false);
    benSide.send("Still here", []);
    await settled();
    const during = await ann.restart().openConversation(ann.viewer, id);
    await settled();
    expect(during.get().messages.map((m) => [m.text, m.removedByChurch])).toEqual([
      ["Hello Ben", false],
      ["Still here", false],
    ]);

    ann.server.removals = read;
    const after = await ann.restart().openConversation(ann.viewer, id);
    await settled();
    expect(after.get().messages.map((m) => [m.text, m.removedByChurch])).toEqual([
      ["", true],
      ["Still here", false],
    ]);
  });

  it("is saved, and screens told, the next time the removals are read after a save that failed", async () => {
    const { c, a, ann, id, annSide } = await talking();
    const changes = jest.fn();
    const stop = a.watchMessages(ann.viewer, changes);
    await settled();
    ann.setActive(false);
    c.churchRemoves(id, annSide.get().messages[0].id, false);
    const write = ann.folder.write;
    ann.folder.write = async (file, text) => {
      if (file.endsWith(`${id}.json`)) throw new Error("disk full");
      return write(file, text);
    };
    ann.setActive(true);
    await settled();
    ann.folder.write = write;

    const saved: string[] = [];
    ann.folder.write = async (file, text) => {
      if (file.endsWith(`${id}.json`)) saved.push(text);
      return write(file, text);
    };
    changes.mockClear();
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.at(-1)).not.toContain("Hello Ben");
    expect(changes).toHaveBeenCalled();
    expect(annSide.get().messages[0]).toMatchObject({ text: "", removedByChurch: true });
    stop();
  });

  it("is never something another person's phone can do: their delete of it changes nothing, and the sender's own delete reads as deleted", async () => {
    const { a, b, ann, ben, annSide, benSide } = await talking();
    const stopA = a.watchMessages(ann.viewer, () => undefined);
    const stopB = b.watchMessages(ben.viewer, () => undefined);
    const first = annSide.get().messages[0].id;
    await expect(benSide.remove(first)).resolves.toMatchObject({ ok: false });
    await settled();
    expect(annSide.get().messages[0]).toMatchObject({ text: "Hello Ben", deleted: false, removedByChurch: false });

    await expect(annSide.remove(first)).resolves.toEqual({ ok: true });
    await settled();
    expect(benSide.get().messages[0]).toMatchObject({ deleted: true, removedByChurch: false });
    stopA();
    stopB();
  });
});

describe("logs", () => {
  it("never carry a message, a name or a key: only fixed words, a code and ids", async () => {
    const { ann, annSide } = await talking();
    ann.online.value = false;
    annSide.send("a secret", []);
    await settled();
    const lines = [...(logWarn as jest.Mock).mock.calls, ...(logError as jest.Mock).mock.calls];
    for (const [what, error, context] of lines) {
      const written = JSON.stringify([what, error, context]);
      expect(written).not.toContain("secret");
      expect(written).not.toContain("Hello");
      expect(written).not.toContain("Ben");
      expect(context.route).toBe("/g/[groupId]/messages");
      expect(context.step).toMatch(/^[a-z]+(_[a-z0-9]+)*$/);
    }
  });
});
