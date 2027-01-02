import { ReadError } from "@/data/backend";

import { encodeBody, type Body } from "./content";
import { fromBytea } from "./identity";
import { fakeChurch, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";
const DAN = "d0000000-0000-4000-8000-000000000004";
const GROUP = "90000000-0000-4000-8000-000000000001";
const SUPPER = "e0000000-0000-4000-8000-000000000001";

const HOUR = 60 * 60 * 1000;
/** The clock every phone and the server start at. */
const START = Date.UTC(2026, 11, 16, 12, 0, 0);
const CLOSES = new Date(START + 168 * HOUR).toISOString();
const PICKED = { uri: "file:///picked/one.jpg", w: 400, h: 300 };

type Church = ReturnType<typeof fakeChurch>;
type Phone = ReturnType<typeof phone>;

const rowsOf = (c: Church, id: string) => c.conversations.get(id)!.rows;
const pathOf = (p: Phone, id: string) => `${p.viewer.userId}/${id}.json`;
const fileOf = (p: Phone, id: string) => JSON.parse(p.folder.files.get(pathOf(p, id))!);
const textsOf = (side: { get(): { messages: { text: string }[] } }) => side.get().messages.map((m) => m.text);

async function reopened(p: Phone) {
  p.setActive(false);
  p.setActive(true);
  await settled();
}

/** Moves every phone's clock and the server's to `at`. */
async function clocksTo(c: Church, at: number, ...phones: Phone[]) {
  c.serverClock.now = new Date(at);
  for (const p of phones) p.advance(at - p.clock.now.getTime());
  await settled();
}

/** Stores a body the screens would never send, as a changed app could. */
async function sendUnchecked(p: Phone, id: string, body: Body) {
  const file = fileOf(p, id);
  const { deviceId } = JSON.parse(p.folder.files.get(`${p.viewer.userId}/device.json`)!);
  const bytes = await p.mls.encrypt(p.lastHandle(), fromBytea(file.group.groupId)!, encodeBody(body));
  const stored = await p.server.send(id, deviceId, file.group.epoch, bytes, null, false);
  if (!stored.ok) throw new Error("not stored");
  await settled();
}

/** An event in the group that Ann hosts and Ben and Cat are going to, each on a phone in front, and its chat's first message. */
async function gathered() {
  const c = fakeChurch({
    [ANN]: { first: "Ann", last: "Lee" },
    [BEN]: { first: "Ben", last: "Ortiz" },
    [CAT]: { first: "Cat", last: "Moss" },
    [DAN]: { first: "Dan", last: "Park" },
  });
  // The group's own chat is off, which is nothing to the event's.
  c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false, [CAT]: false, [DAN]: false });
  c.groups.get(GROUP)!.chat = false;
  const chat = c.addEvent(SUPPER, "Harvest Supper", GROUP, { [ANN]: true, [BEN]: false, [CAT]: false }, CLOSES);
  const [ann, ben, cat, dan] = [ANN, BEN, CAT, DAN].map((id, i) => phone(c, id, i + 1));
  const [a, b, k, d] = [ann, ben, cat, dan].map((p) => p.start());
  for (const [messages, p] of [[a, ann], [b, ben], [k, cat], [d, dan]] as const) {
    await messages.setUpMessages(p.viewer);
    messages.watchMessages(p.viewer, () => undefined);
  }
  await settled();
  const annSide = await a.openConversation(ann.viewer, chat);
  annSide.send("Doors open at 6", []);
  await settled();
  const benSide = await b.openConversation(ben.viewer, chat);
  const catSide = await k.openConversation(cat.viewer, chat);
  await settled();
  return { c, chat, ann, ben, cat, dan, a, b, k, d, annSide, benSide, catSide };
}

describe("an event's chat", () => {
  it("is found from the event and named after it and its group, for the people in it alone", async () => {
    const { chat, b, d, ben, dan, benSide } = await gathered();
    expect(textsOf(benSide)).toEqual(["Doors open at 6"]);
    expect(benSide.get()).toMatchObject({ kind: "event", title: "Harvest Supper · Thursday Group", closed: false, joinedLate: false });
    expect(benSide.get().people.map((p) => p.name).sort()).toEqual(["Ann Lee", "Cat Moss"]);
    await expect(b.eventChat(ben.viewer, SUPPER)).resolves.toBe(chat);
    await expect(d.eventChat(dan.viewer, SUPPER)).resolves.toBeNull();
    await expect(d.conversations(dan.viewer)).resolves.toEqual([]);
    await expect(b.leaveChat(ben.viewer, chat)).resolves.toEqual({ ok: false, message: "Only a chat can be left." });
  });

  it("isn't answered as none when the list, or the event of a chat in it, couldn't be read", async () => {
    const { b, d, ben, dan } = await gathered();
    ben.online.value = false;
    await expect(b.eventChat(ben.viewer, SUPPER)).rejects.toThrow(ReadError);
    ben.online.value = true;
    const list = ben.server.list;
    ben.server.list = async (orgId) => (await list(orgId))!.map((row) => ({ ...row, event: null }));
    await expect(b.eventChat(ben.viewer, SUPPER)).rejects.toThrow(ReadError);
    await expect(d.eventChat(dan.viewer, SUPPER)).resolves.toBeNull();
  });

  it("mutes for someone who never muted it before, and for them alone", async () => {
    const { chat, a, b, ann, ben } = await gathered();
    await expect(b.muteConversation(ben.viewer, chat, true)).resolves.toEqual({ ok: true });
    await expect(b.conversationMuted(ben.viewer, chat)).resolves.toBe(true);
    await expect(a.conversationMuted(ann.viewer, chat)).resolves.toBe(false);
    await expect(b.muteConversation(ben.viewer, chat, false)).resolves.toEqual({ ok: true });
    await expect(b.conversationMuted(ben.viewer, chat)).resolves.toBe(false);
  });

  it("follows the event's title", async () => {
    const { c, b, ben } = await gathered();
    c.events.get(SUPPER)!.title = "Harvest Dinner";
    expect((await b.conversations(ben.viewer))[0].title).toBe("Harvest Dinner · Thursday Group");
  });

  it("is still listed when the events couldn't be read, as Event chat until they can", async () => {
    const { chat, b, ben } = await gathered();
    ben.eventsUnreadable.value = true;
    await expect(ben.restart().conversations(ben.viewer)).resolves.toEqual([expect.objectContaining({ id: chat, title: "Event chat" })]);
    ben.eventsUnreadable.value = false;
    expect((await b.conversations(ben.viewer))[0].title).toBe("Harvest Supper · Thursday Group");
  });
});

describe("leaving and joining an event's chat", () => {
  it("hands someone who can't go nothing more at once, and deletes the chat from their phone when it next checks", async () => {
    const { c, chat, cat, k, annSide, benSide, catSide } = await gathered();
    c.leaveEvent(SUPPER, CAT);
    annSide.send("After Cat left", []);
    await settled();
    expect(textsOf(benSide)).toEqual(["Doors open at 6", "After Cat left"]);
    expect(textsOf(catSide)).toEqual(["Doors open at 6"]);
    await reopened(cat);
    await expect(k.conversations(cat.viewer)).resolves.toEqual([]);
    expect(cat.folder.files.has(pathOf(cat, chat))).toBe(false);
    expect(textsOf(catSide)).toEqual([]);
  });

  it("shows someone who joins later only what is sent from then on", async () => {
    const { c, chat, ben, d, dan, annSide } = await gathered();
    c.joinEvent(SUPPER, DAN);
    await reopened(ben);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    annSide.send("Good, Dan", []);
    await settled();
    const danSide = await d.openConversation(dan.viewer, chat);
    await settled();
    expect(textsOf(danSide)).toEqual(["Good, Dan"]);
    expect(danSide.get()).toMatchObject({ joinedLate: true, notJoinedFor: null });
  });

  it("lets someone who left and came back before any phone acted stay, with nothing from before", async () => {
    const { c, chat, ann, ben, cat, annSide, benSide, catSide } = await gathered();
    for (const p of [ann, ben, cat]) p.setActive(false);
    c.leaveEvent(SUPPER, CAT);
    c.joinEvent(SUPPER, CAT);
    // Cat's own phone is first in front: it can't take itself out, so both changes wait for another's.
    await reopened(cat);
    expect(c.conversations.get(chat)!.pending.map((p) => p.change)).toEqual(["remove", "add"]);
    await reopened(ben);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    benSide.send("Welcome back", []);
    await settled();
    await reopened(cat);
    expect(textsOf(catSide)).toEqual(["Welcome back"]);
    expect(catSide.get().joinedLate).toBe(true);
    expect(fileOf(cat, chat).messages.map((m: { text: string }) => m.text)).toEqual(["Welcome back"]);
    await reopened(ann);
    expect(textsOf(annSide)).toEqual(["Doors open at 6", "Welcome back"]);
  });

  it("lets someone who left and came back stay when another person joins before any phone acted", async () => {
    const { c, chat, ann, ben, cat, dan, d, benSide, catSide } = await gathered();
    for (const p of [ann, ben, cat, dan]) p.setActive(false);
    c.leaveEvent(SUPPER, CAT);
    c.joinEvent(SUPPER, CAT);
    c.joinEvent(SUPPER, DAN);
    await reopened(ben);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    benSide.send("Welcome, both", []);
    await settled();
    await reopened(cat);
    await reopened(dan);
    const danSide = await d.openConversation(dan.viewer, chat);
    await settled();
    expect(textsOf(catSide)).toEqual(["Welcome, both"]);
    expect(textsOf(danSide)).toEqual(["Welcome, both"]);
  });

  it("lets someone stay who left before they had a phone set up, and came back with one", async () => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" }, [DAN]: { first: "Dan", last: "Park" } });
    c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false, [DAN]: false });
    const chat = c.addEvent(SUPPER, "Harvest Supper", GROUP, { [ANN]: true, [BEN]: false, [DAN]: false }, CLOSES);
    const [ann, ben, dan] = [ANN, BEN, DAN].map((id, i) => phone(c, id, i + 1));
    const [a, b, d] = [ann, ben, dan].map((p) => p.start());
    for (const [messages, p] of [[a, ann], [b, ben]] as const) {
      await messages.setUpMessages(p.viewer);
      messages.watchMessages(p.viewer, () => undefined);
    }
    const annSide = await a.openConversation(ann.viewer, chat);
    annSide.send("Doors open at 6", []);
    await settled();

    // None of Dan's phones is in the group, so this removal has nothing to take out.
    c.leaveEvent(SUPPER, DAN);
    await d.setUpMessages(dan.viewer);
    d.watchMessages(dan.viewer, () => undefined);
    c.joinEvent(SUPPER, DAN);
    expect(c.conversations.get(chat)!.pending.map((p) => p.change)).toEqual(["remove", "add"]);
    for (let round = 0; round < 3; round += 1) for (const p of [ben, ann, dan]) await reopened(p);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    annSide.send("Good, Dan", []);
    await settled();
    const danSide = await d.openConversation(dan.viewer, chat);
    await settled();
    expect(textsOf(danSide)).toEqual(["Good, Dan"]);
  });

  it("keeps what someone sent and read after they came back, when a phone takes them out later", async () => {
    const { c, chat, ann, ben, cat, annSide, benSide, catSide } = await gathered();
    c.leaveEvent(SUPPER, CAT);
    annSide.send("While Cat was out", []);
    await settled();
    // Cat's phone still holds the keys the chat is using, and nobody has acted on either change.
    c.joinEvent(SUPPER, CAT);
    catSide.send("I am bringing salad", []);
    await settled();
    for (const p of [ann, ben, cat]) await reopened(p);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    annSide.send("Lovely", []);
    await settled();
    expect(textsOf(catSide)).toEqual(["I am bringing salad", "Lovely"]);
    expect(catSide.get().messages[0]).toMatchObject({ mine: true, status: "sent" });
    expect(catSide.get().joinedLate).toBe(true);
    expect(fileOf(cat, chat).messages.map((m: { text: string }) => m.text)).toEqual(["I am bringing salad", "Lovely"]);
    for (const side of [annSide, benSide]) {
      expect(textsOf(side)).toEqual(["Doors open at 6", "While Cat was out", "I am bringing salad", "Lovely"]);
    }
  });

  it("drops what is from before someone was back as soon as their phone learns they are back, with no phone having acted", async () => {
    const { c, chat, ann, ben, cat, annSide, catSide } = await gathered();
    for (const p of [ann, ben]) p.setActive(false);
    c.leaveEvent(SUPPER, CAT);
    annSide.send("While Cat was out", []);
    await settled();
    c.joinEvent(SUPPER, CAT);
    await reopened(cat);
    expect(c.conversations.get(chat)!.pending).toHaveLength(2);
    expect(textsOf(catSide)).toEqual([]);
    expect(fileOf(cat, chat).messages).toEqual([]);
  });

  it("lets the person whose phone started the chat back in, each time they leave and return", async () => {
    const { c, chat, ann, ben, annSide, benSide } = await gathered();
    for (const round of ["first", "second"]) {
      c.leaveEvent(SUPPER, ANN);
      await reopened(ann);
      expect(ann.folder.files.has(pathOf(ann, chat))).toBe(false);
      await reopened(ben);
      benSide.send(`While Ann was out, ${round}`, []);
      await settled();
      c.joinEvent(SUPPER, ANN);
      await reopened(ben);
      await reopened(ann);
      expect(c.conversations.get(chat)!.pending).toEqual([]);
      benSide.send(`Welcome back, ${round}`, []);
      await settled();
      annSide.send(`Hi again, ${round}`, []);
      await settled();
      expect(textsOf(annSide)).toEqual([`Welcome back, ${round}`, `Hi again, ${round}`]);
      expect(annSide.get().messages[1]).toMatchObject({ mine: true, status: "sent" });
      expect(textsOf(benSide).slice(-3)).toEqual([`While Ann was out, ${round}`, `Welcome back, ${round}`, `Hi again, ${round}`]);
    }
  });

  it("lets the person whose phone started the chat back in when no phone had taken them out", async () => {
    const { c, chat, ann, ben, annSide, benSide } = await gathered();
    ben.setActive(false);
    c.leaveEvent(SUPPER, ANN);
    await reopened(ann);
    c.joinEvent(SUPPER, ANN);
    await reopened(ann);
    annSide.send("Back already", []);
    await settled();
    await reopened(ben);
    await reopened(ann);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    benSide.send("Good", []);
    await settled();
    expect(textsOf(annSide)).toEqual(["Back already", "Good"]);
    expect(textsOf(benSide)).toEqual(["Doors open at 6", "Back already", "Good"]);
  });

  it.each([
    ["whose phone started the chat", "ann"],
    ["who was let in to it", "ben"],
  ] as const)("sends for someone %s, back before any other phone acted, after others had joined", async (_who, name) => {
    const { c, chat, ...rest } = await gathered();
    const { ann, ben, cat } = rest;
    const [back, side, other] = name === "ann" ? [ann, rest.annSide, ben] : [ben, rest.benSide, ann];
    c.joinEvent(SUPPER, DAN);
    await reopened(other);
    expect(c.conversations.get(chat)!.epoch).toBe(2);
    await reopened(back);
    for (const p of [ann, ben, cat, rest.dan]) p.setActive(false);
    c.leaveEvent(SUPPER, back.viewer.userId);
    await reopened(back);
    expect(back.folder.files.has(pathOf(back, chat))).toBe(false);
    c.joinEvent(SUPPER, back.viewer.userId);
    await reopened(back);
    side.send("Back already", []);
    await settled();
    expect(side.get().messages.at(-1)).toMatchObject({ text: "Back already", status: "sent" });
    expect(fileOf(back, chat)).toMatchObject({ group: { epoch: 2 }, unopened: 0 });

    await reopened(other);
    await reopened(back);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    side.send("Still here", []);
    await settled();
    await reopened(cat);
    expect(textsOf(side)).toEqual(["Back already", "Still here"]);
    expect(textsOf(rest.catSide)).toEqual(["Doors open at 6", "Back already", "Still here"]);
  });

  it("finds the group again when the phone that started the chat stopped between rejoining and saving", async () => {
    const { c, chat, ann, ben, benSide } = await gathered();
    ann.setActive(false);
    c.leaveEvent(SUPPER, ANN);
    await reopened(ben);
    c.joinEvent(SUPPER, ANN);
    // Let in, but the app stops before the file says so.
    await reopened(ben);
    const welcome = rowsOf(c, chat).at(-1)!;
    expect(welcome.type).toBe("welcome");
    const { group, cursor } = fileOf(ann, chat);
    await reopened(ann);
    const late = fileOf(ann, chat);
    expect(late.group.groupId).toBe(group.groupId);
    expect(cursor).toBeLessThan(welcome.seq);
    const stopped = { ...late, cursor: welcome.seq - 1, group: { groupId: null, epoch: 0, staged: false, unanswered: null } };
    ann.setActive(false);
    ann.folder.files.set(pathOf(ann, chat), JSON.stringify(stopped));
    const restarted = ann.restart();
    ann.setActive(true);
    await restarted.setUpMessages(ann.viewer);
    const side = await restarted.openConversation(ann.viewer, chat);
    await settled();
    side.send("Made it", []);
    await settled();
    expect(side.get().messages.at(-1)).toMatchObject({ text: "Made it", status: "sent" });
    expect(textsOf(benSide).at(-1)).toBe("Made it");
  });

  it("lets someone back in whose own first commit lost, into the group the others are in", async () => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Fox" } });
    c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false });
    const chat = c.addEvent(SUPPER, "Harvest Supper", GROUP, { [ANN]: true, [BEN]: false }, CLOSES);
    const phones = [phone(c, ANN, 1), phone(c, BEN, 2)];
    const apps = phones.map((p) => p.start());
    for (const [i, p] of phones.entries()) {
      await apps[i].setUpMessages(p.viewer);
      apps[i].watchMessages(p.viewer, () => undefined);
    }
    const sides = await Promise.all(phones.map((p, i) => apps[i].openConversation(p.viewer, chat)));
    for (const [i, side] of sides.entries()) side.send(`Hello from ${i}`, []);
    await settled();
    const made = phones.map((p) => [...p.stores.values()][0].groups.size);
    expect([...made].sort()).toEqual([1, 2]);
    const loser = made.indexOf(2);
    const winner = 1 - loser;
    c.leaveEvent(SUPPER, phones[loser].viewer.userId);
    await reopened(phones[loser]);
    await reopened(phones[winner]);
    c.joinEvent(SUPPER, phones[loser].viewer.userId);
    await reopened(phones[winner]);
    await reopened(phones[loser]);
    sides[loser].send("Back", []);
    await settled();
    expect(fileOf(phones[loser], chat).group.groupId).toBe(fileOf(phones[winner], chat).group.groupId);
    expect(textsOf(sides[loser])).toEqual(["Back"]);
    expect(textsOf(sides[winner]).at(-1)).toBe("Back");
  });

  it("goes while a setting hides it and is back with its messages, and deletes nothing from the phone", async () => {
    const { c, chat, b, ben } = await gathered();
    c.events.get(SUPPER)!.chat = false;
    await reopened(ben);
    await expect(b.conversations(ben.viewer)).resolves.toEqual([]);
    await expect(b.eventChat(ben.viewer, SUPPER)).resolves.toBeNull();
    expect(ben.folder.files.has(pathOf(ben, chat))).toBe(true);
    c.events.get(SUPPER)!.chat = true;
    await reopened(ben);
    await expect(b.conversations(ben.viewer)).resolves.toEqual([expect.objectContaining({ id: chat, preview: "Doors open at 6" })]);
  });

  it("keeps the chat on the phone when whether they are still in it can't be read", async () => {
    const { c, chat, cat } = await gathered();
    c.leaveEvent(SUPPER, CAT);
    const { member } = cat.server;
    cat.server.member = async () => null;
    await reopened(cat);
    expect(cat.folder.files.has(pathOf(cat, chat))).toBe(true);
    cat.server.member = member;
    await reopened(cat);
    expect(cat.folder.files.has(pathOf(cat, chat))).toBe(false);
  });

  it("is deleted from every phone with the event", async () => {
    const { c, chat, ann, ben, b } = await gathered();
    c.deleteEvent(SUPPER);
    for (const p of [ann, ben]) {
      await reopened(p);
      expect(p.folder.files.has(pathOf(p, chat))).toBe(false);
    }
    await expect(b.conversations(ben.viewer)).resolves.toEqual([]);
  });
});

describe("removing a message from an event's chat", () => {
  it("shows as Removed by a host on every phone", async () => {
    const { b, ben, annSide, benSide, catSide } = await gathered();
    benSide.send("Off topic", []);
    await settled();
    const target = annSide.get().messages[1].id;
    expect(annSide.get().canRemoveOthers).toBe(true);
    expect(benSide.get().canRemoveOthers).toBe(false);
    await expect(annSide.remove(target)).resolves.toEqual({ ok: true });
    await settled();
    for (const side of [annSide, benSide, catSide]) {
      expect(side.get().messages[1]).toMatchObject({ id: target, deleted: true, removedBy: "host", text: "" });
    }
    expect((await b.conversations(ben.viewer))[0].preview).toBe("Removed by a host");
  });

  it("is refused for someone who doesn't host, and ignored when their phone sends it anyway", async () => {
    const { chat, ben, annSide, benSide, catSide } = await gathered();
    const target = annSide.get().messages[0].id;
    await expect(benSide.remove(target)).resolves.toMatchObject({ ok: false });
    await sendUnchecked(ben, chat, { k: "delete", target });
    for (const side of [annSide, benSide, catSide]) expect(side.get().messages[0]).toMatchObject({ deleted: false, text: "Doors open at 6" });
  });

  it("waits while the hosts can't be read, and is settled at a later check even once the chat has closed", async () => {
    const { c, ann, ben, annSide, benSide } = await gathered();
    benSide.send("Off topic", []);
    await settled();
    const target = annSide.get().messages[1].id;
    ben.rolesUnreadable.value = true;
    await annSide.remove(target);
    await settled();
    expect(benSide.get().messages[1].deleted).toBe(false);
    await clocksTo(c, START + 168 * HOUR, ann, ben);
    ben.rolesUnreadable.value = false;
    await reopened(ben);
    expect(benSide.get().messages[1]).toMatchObject({ deleted: true, removedBy: "host" });
  });
});

describe("an event's chat after 7 days", () => {
  it("turns read-only at the close on the screen that is open, with what was read still there", async () => {
    const { c, ann, ben, annSide } = await gathered();
    await clocksTo(c, START + 168 * HOUR - 1, ann, ben);
    expect(annSide.get()).toMatchObject({ closed: false, canRemoveOthers: true });
    await clocksTo(c, START + 168 * HOUR, ann, ben);
    expect(annSide.get()).toMatchObject({ closed: true, canRemoveOthers: false });
    expect(textsOf(annSide)).toEqual(["Doors open at 6"]);
  });

  it("stores no text, photo, reaction, edit, delete, removal, Seen or typing, and makes no commit", async () => {
    const { c, chat, ann, ben, dan, annSide, benSide } = await gathered();
    benSide.send("See you there", []);
    await settled();
    const [host, bens] = benSide.get().messages;
    await clocksTo(c, START + 168 * HOUR, ann, ben, dan);
    c.joinEvent(SUPPER, DAN);
    const before = rowsOf(c, chat).length;

    ben.disk.outside.set(PICKED.uri, new Uint8Array([1, 2, 3]));
    benSide.send("Too late", []);
    benSide.send("", [], { photos: [PICKED] });
    await settled();
    expect(benSide.get().messages.slice(2).map((m) => m.status)).toEqual(["failed", "failed"]);
    benSide.retry(benSide.get().messages[2].id);
    await expect(benSide.react(host.id, "👍")).resolves.toMatchObject({ ok: false });
    await expect(benSide.edit(bens.id, "Changed", [])).resolves.toMatchObject({ ok: false });
    await expect(benSide.remove(bens.id)).resolves.toMatchObject({ ok: false });
    await expect(annSide.remove(bens.id)).resolves.toMatchObject({ ok: false });
    benSide.typing();
    annSide.markRead();
    for (const p of [ann, ben, dan]) await reopened(p);

    expect(rowsOf(c, chat)).toHaveLength(before);
    expect(c.bucket.size).toBe(0);
    expect(c.conversations.get(chat)!.pending).toHaveLength(1);
    expect(annSide.get().messages[1]).toMatchObject({ text: "See you there", deleted: false });
  });

  it("leaves a message Not sent when the server closed the chat before this phone's clock did", async () => {
    const { c, benSide } = await gathered();
    c.serverClock.now = new Date(START + 168 * HOUR);
    benSide.send("Just too late", []);
    await settled();
    expect(benSide.get().messages[1]).toMatchObject({ text: "Just too late", status: "failed" });
  });

  it("shows a host added after the close a closed chat, not one that waits for someone", async () => {
    const { c, chat, ann, dan, d } = await gathered();
    await clocksTo(c, START + 169 * HOUR, ann, dan);
    c.joinEvent(SUPPER, DAN, true);
    const danSide = await d.openConversation(dan.viewer, chat);
    await settled();
    expect(danSide.get()).toMatchObject({ closed: true, notJoinedFor: null, messages: [] });
    expect((await d.conversations(dan.viewer))[0].notJoinedFor).toBeNull();
  });

  it("is still closed after a restart that can't read the events, and opens again when the event moves", async () => {
    const { c, chat, ann, ben, annSide } = await gathered();
    await clocksTo(c, START + 168 * HOUR, ann, ben);
    expect(fileOf(ann, chat).closesAt).toBe(CLOSES);
    ben.eventsUnreadable.value = true;
    const restarted = ben.restart();
    await restarted.setUpMessages(ben.viewer);
    expect((await restarted.openConversation(ben.viewer, chat)).get().closed).toBe(true);
    c.events.get(SUPPER)!.closesAt = new Date(START + 400 * HOUR).toISOString();
    await reopened(ann);
    expect(annSide.get().closed).toBe(false);
    annSide.send("New date!", []);
    await settled();
    expect(annSide.get().messages[1]).toMatchObject({ text: "New date!", status: "sent" });
  });

  it("keeps a new close time on a quiet chat for a restart that can't read the events", async () => {
    const { c, chat, ann } = await gathered();
    const later = new Date(START + 400 * HOUR).toISOString();
    c.events.get(SUPPER)!.closesAt = later;
    await reopened(ann);
    ann.eventsUnreadable.value = true;
    const restarted = ann.restart();
    await restarted.setUpMessages(ann.viewer);
    await restarted.openConversation(ann.viewer, chat);
    await settled();
    expect(fileOf(ann, chat).closesAt).toBe(later);
  });
});
