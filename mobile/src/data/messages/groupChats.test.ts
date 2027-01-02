import { ReadError } from "@/data/backend";

import { encodeBody, type Body } from "./content";
import { fromBytea } from "./identity";
import { fakeChurch, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";
const DAN = "d0000000-0000-4000-8000-000000000004";
const GROUP = "90000000-0000-4000-8000-000000000001";
const TEAM = "70000000-0000-4000-8000-000000000001";

type Church = ReturnType<typeof fakeChurch>;
type Phone = ReturnType<typeof phone>;

const church = () =>
  fakeChurch({
    [ANN]: { first: "Ann", last: "Lee" },
    [BEN]: { first: "Ben", last: "Ortiz" },
    [CAT]: { first: "Cat", last: "Moss" },
    [DAN]: { first: "Dan", last: "Park" },
  });

const rowsOf = (c: Church, id: string) => c.conversations.get(id)!.rows;
const fileOf = (p: Phone, id: string) => JSON.parse(p.folder.files.get(`${p.viewer.userId}/${id}.json`)!);
const textsOf = (side: { get(): { messages: { text: string }[] } }) => side.get().messages.map((m) => m.text);

/** Comes back to the front, as a phone does when the app is opened again. */
async function reopened(p: Phone) {
  p.setActive(false);
  p.setActive(true);
  await settled();
}

/**
 * Stores a body the screens would never send, encrypted as this phone's own, the way a changed
 * app could: the conversation's other phones open it like any message of this person's.
 */
async function sendUnchecked(p: Phone, id: string, body: Body) {
  const file = fileOf(p, id);
  const { deviceId } = JSON.parse(p.folder.files.get(`${p.viewer.userId}/device.json`)!);
  const bytes = await p.mls.encrypt(p.lastHandle(), fromBytea(file.group.groupId)!, encodeBody(body));
  const stored = await p.server.send(id, deviceId, file.group.epoch, bytes, null, false);
  if (!stored.ok) throw new Error("not stored");
  await settled();
}

/** A group led by Ann with Ben and Cat in it, each on a phone that is in front, and its chat's first message. */
async function gathered() {
  const c = church();
  const chat = c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false, [CAT]: false });
  const ann = phone(c, ANN, 1);
  const ben = phone(c, BEN, 2);
  const cat = phone(c, CAT, 3);
  const a = ann.start();
  const b = ben.start();
  const k = cat.start();
  for (const [messages, p] of [[a, ann], [b, ben], [k, cat]] as const) {
    await messages.setUpMessages(p.viewer);
    messages.watchMessages(p.viewer, () => undefined);
  }
  await settled();
  const annSide = await a.openConversation(ann.viewer, chat);
  annSide.send("Welcome, everyone", []);
  await settled();
  const benSide = await b.openConversation(ben.viewer, chat);
  const catSide = await k.openConversation(cat.viewer, chat);
  await settled();
  return { c, chat, ann, ben, cat, a, b, k, annSide, benSide, catSide };
}

/** The same group with a team in it, led by Ben with Cat on it, and its chat's first message. */
async function serving() {
  const world = await gathered();
  const { c, b, k, ben, cat } = world;
  const chat = c.addTeam(TEAM, "Hospitality", GROUP, { [BEN]: true, [CAT]: false });
  const benSide = await b.openConversation(ben.viewer, chat);
  benSide.send("Thanks for serving", []);
  await settled();
  const catSide = await k.openConversation(cat.viewer, chat);
  catSide.send("Glad to", []);
  await settled();
  return { ...world, teamChat: chat, benTeam: benSide, catTeam: catSide };
}

describe("a group's chat", () => {
  it("is listed under the group's name before anyone has written in it, with nobody to wait for", async () => {
    const c = church();
    const chat = c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false });
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await expect(a.conversations(ann.viewer)).resolves.toEqual([
      expect.objectContaining({ id: chat, kind: "group", title: "Thursday Group", preview: null, notJoinedFor: null }),
    ]);
    await expect(a.groupChat(ann.viewer, GROUP)).resolves.toBe(chat);
  });

  it("reaches every member's phone, names the sender, and stores only commits, welcomes and ciphertext", async () => {
    const { c, chat, annSide, benSide, catSide } = await gathered();
    expect(textsOf(benSide)).toEqual(["Welcome, everyone"]);
    expect(textsOf(catSide)).toEqual(["Welcome, everyone"]);
    expect(benSide.get()).toMatchObject({ kind: "group", title: "Thursday Group", joinedLate: false });
    expect(benSide.get().people.map((p) => p.name).sort()).toEqual(["Ann Lee", "Cat Moss"]);
    catSide.send("Thanks, Ann", []);
    await settled();
    expect(textsOf(annSide)).toEqual(["Welcome, everyone", "Thanks, Ann"]);
    expect(new Set(rowsOf(c, chat).map((r) => r.type))).toEqual(new Set(["commit", "welcome", "application"]));
    for (const row of rowsOf(c, chat)) expect(new TextDecoder().decode(row.bytes)).not.toContain("Thanks, Ann");
  });

  it("can't be left, and is not offered while its switch is off or to someone outside the group", async () => {
    const { c, chat, a, ann } = await gathered();
    await expect(a.leaveChat(ann.viewer, chat)).resolves.toEqual({ ok: false, message: "Only a chat can be left." });
    const dan = phone(c, DAN, 4);
    await expect(dan.start().groupChat(dan.viewer, GROUP)).resolves.toBeNull();
    c.groups.get(GROUP)!.chat = false;
    await expect(a.groupChat(ann.viewer, GROUP)).resolves.toBeNull();
    await expect(a.conversations(ann.viewer)).resolves.toEqual([]);
  });

  it("isn't answered as off when the list couldn't be read, for a group or a team", async () => {
    const { chat, teamChat, b, ben } = await serving();
    ben.online.value = false;
    await expect(b.groupChat(ben.viewer, GROUP)).rejects.toThrow(ReadError);
    await expect(b.teamChat(ben.viewer, TEAM)).rejects.toThrow(ReadError);
    ben.online.value = true;
    await expect(b.groupChat(ben.viewer, GROUP)).resolves.toBe(chat);
    await expect(b.teamChat(ben.viewer, TEAM)).resolves.toBe(teamChat);
  });

  it("mutes for the member alone, making their own row", async () => {
    const { chat, a, b, ann, ben } = await gathered();
    await expect(a.muteConversation(ann.viewer, chat, true)).resolves.toEqual({ ok: true });
    await expect(a.conversationMuted(ann.viewer, chat)).resolves.toBe(true);
    await expect(b.conversationMuted(ben.viewer, chat)).resolves.toBe(false);
  });
});

describe("someone added to a group", () => {
  it("gets its chat from that point, let in by whichever member's phone is next in front, under the joined-late line", async () => {
    const { c, chat, ann, ben, annSide } = await gathered();
    const dan = phone(c, DAN, 4);
    const d = dan.start();
    await d.setUpMessages(dan.viewer);
    await expect(d.conversations(dan.viewer)).resolves.toEqual([]);

    c.joinGroup(GROUP, DAN);
    // Listed at once, since access is the server's; this phone holds no keys until a member's phone lets it in.
    await expect(d.conversations(dan.viewer)).resolves.toEqual([
      expect.objectContaining({ id: chat, notJoinedFor: "someone in this chat", preview: null }),
    ]);
    await reopened(ben);
    expect(c.conversations.get(chat)!.pending).toEqual([]);

    annSide.send("Good to have you, Dan", []);
    await settled();
    const danSide = await d.openConversation(dan.viewer, chat);
    await settled();
    expect(textsOf(danSide)).toEqual(["Good to have you, Dan"]);
    expect(danSide.get()).toMatchObject({ joinedLate: true, notJoinedFor: null });
    danSide.send("Thanks", []);
    await settled();
    expect(textsOf(annSide)).toEqual(["Welcome, everyone", "Good to have you, Dan", "Thanks"]);
    void ann;
  });

  it("is let in by a phone whose Messages tab was never opened this launch", async () => {
    const { c, chat, ann, ben, cat } = await gathered();
    ann.setActive(false);
    cat.setActive(false);
    const dan = phone(c, DAN, 4);
    const d = dan.start();
    await d.setUpMessages(dan.viewer);
    c.joinGroup(GROUP, DAN);
    expect(c.conversations.get(chat)!.pending).toHaveLength(1);

    // A new launch: only the member layout's watch runs, as on any tab but Messages.
    const b = ben.restart();
    b.watchMessages(ben.viewer, () => undefined);
    await settled();
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    const commits = rowsOf(c, chat).filter((r) => r.type === "commit");
    expect(JSON.parse(new TextDecoder().decode(commits[commits.length - 1].bytes)).members.some((m: string) => m.startsWith(DAN))).toBe(true);
  });

  it("is let in by a phone that launched with no connection, once it is in front again with one", async () => {
    const { c, chat, ann, ben, cat } = await gathered();
    ann.setActive(false);
    cat.setActive(false);
    const dan = phone(c, DAN, 4);
    await dan.start().setUpMessages(dan.viewer);
    c.joinGroup(GROUP, DAN);

    ben.online.value = false;
    const b = ben.restart();
    b.watchMessages(ben.viewer, () => undefined);
    await settled();
    expect(c.conversations.get(chat)!.pending).toHaveLength(1);

    ben.online.value = true;
    await reopened(ben);
    expect(c.conversations.get(chat)!.pending).toEqual([]);
  });

  it("sets up at launch a phone that has never opened Messages, so what is sent to it next arrives", async () => {
    const c = church();
    const chat = c.addGroup(GROUP, "Thursday Group", { [ANN]: true, [BEN]: false });
    const ann = phone(c, ANN, 1);
    ann.start().watchMessages(ann.viewer, () => undefined);
    await settled();
    expect([...c.devices.values()].map((d) => d.profileId)).toEqual([ANN]);
    const ben = phone(c, BEN, 2);
    const b = ben.start();
    await b.setUpMessages(ben.viewer);
    (await b.openConversation(ben.viewer, chat)).send("Snacks are on me", []);
    await settled();
    expect(ann.folder.files.get(`${ANN}/${chat}.json`)).toContain("Snacks are on me");
  });

  it("makes no keys at launch while the church has Messages off", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    ann.server.enabled = async () => false;
    ann.start().watchMessages(ann.viewer, () => undefined);
    await settled();
    expect(c.devices.size).toBe(0);
    expect(ann.keychain.size).toBe(0);
  });
});

describe("someone removed from a group", () => {
  it("is handed nothing more at once, is taken out of the keys by the next member's phone, and loses the chat from their phone", async () => {
    const { c, chat, cat, k, annSide, benSide, catSide } = await gathered();
    const membersIn = () => {
      const commits = rowsOf(c, chat).filter((r) => r.type === "commit");
      return JSON.parse(new TextDecoder().decode(commits[commits.length - 1].bytes)).members as string[];
    };
    expect(membersIn().some((m) => m.startsWith(CAT))).toBe(true);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(true);

    c.leaveGroup(GROUP, CAT);
    annSide.send("After Cat left", []);
    await settled();
    expect(textsOf(benSide)).toEqual(["Welcome, everyone", "After Cat left"]);
    expect(textsOf(catSide)).toEqual(["Welcome, everyone"]);
    await expect(cat.server.fetch(chat, [...c.devices].find(([, d]) => d.profileId === CAT)![0], 0, 50)).resolves.toBeNull();
    // Ben's phone heard of Ann's message and committed the removal the server had queued.
    expect(c.conversations.get(chat)!.pending).toEqual([]);
    expect(membersIn().some((m) => m.startsWith(CAT))).toBe(false);

    await reopened(cat);
    await expect(k.conversations(cat.viewer)).resolves.toEqual([]);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(false);
    // The conversation Cat still had open shows none of it.
    expect(textsOf(catSide)).toEqual([]);

    // Written on the screen still open: nothing of it is kept on the phone.
    catSide.send("Am I still here?", []);
    await settled();
    expect(textsOf(catSide)).toEqual([]);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(false);
  });

  it("shows none of it on the screen still open when its photos couldn't be deleted from the phone", async () => {
    const { c, chat, cat, catSide } = await gathered();
    const remove = cat.folder.remove;
    cat.folder.remove = async (path) => {
      if (path.includes("photos/")) throw new Error("disk");
      await remove(path);
    };
    c.leaveGroup(GROUP, CAT);
    await reopened(cat);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(false);
    expect(textsOf(catSide)).toEqual([]);
  });

  it("shows what is written after they are added again on the screen that stayed open, and nothing from before", async () => {
    const { c, chat, ann, cat, annSide, catSide } = await gathered();
    c.leaveGroup(GROUP, CAT);
    await reopened(ann);
    await reopened(cat);
    expect(textsOf(catSide)).toEqual([]);

    c.joinGroup(GROUP, CAT);
    await reopened(ann);
    annSide.send("Welcome back", []);
    await settled();
    await reopened(cat);
    expect(textsOf(catSide)).toEqual(["Welcome back"]);
    expect(fileOf(cat, chat).messages.map((m: { text: string }) => m.text)).toEqual(["Welcome back"]);
  });

  it("keeps what was read on the phone while the chat is only switched off, and shows it again when it is back on", async () => {
    const { c, chat, ben, b } = await gathered();
    c.groups.get(GROUP)!.chat = false;
    await reopened(ben);
    await expect(b.conversations(ben.viewer)).resolves.toEqual([]);
    expect(ben.folder.files.has(`${BEN}/${chat}.json`)).toBe(true);
    c.groups.get(GROUP)!.chat = true;
    await reopened(ben);
    await expect(b.conversations(ben.viewer)).resolves.toEqual([expect.objectContaining({ id: chat, preview: "Welcome, everyone" })]);
  });

  it("keeps the chat on the phone when whether they are still in the group can't be read", async () => {
    const { c, chat, cat } = await gathered();
    c.leaveGroup(GROUP, CAT);
    const member = cat.server.member;
    cat.server.member = async () => null;
    await reopened(cat);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(true);
    cat.server.member = member;
    await reopened(cat);
    expect(cat.folder.files.has(`${CAT}/${chat}.json`)).toBe(false);
  });
});

describe("removing someone else's message", () => {
  it("is honoured from the group's leader: it shows as Removed by a leader on every phone", async () => {
    const { c, chat, a, b, ann, ben, annSide, benSide, catSide } = await gathered();
    benSide.send("Off topic", []);
    await settled();
    const target = annSide.get().messages[1].id;
    expect(annSide.get().canRemoveOthers).toBe(true);
    expect(benSide.get().canRemoveOthers).toBe(false);

    await expect(annSide.remove(target)).resolves.toEqual({ ok: true });
    await settled();
    for (const side of [annSide, benSide, catSide]) {
      expect(side.get().messages[1]).toMatchObject({ id: target, deleted: true, removedBy: "leader", text: "" });
    }
    expect((await b.conversations(ben.viewer))[0].preview).toBe("Removed by a leader");
    expect((await a.conversations(ann.viewer))[0].preview).toBe("Removed by a leader");
    // The removal is one more ciphertext row, with no mark for a push.
    const last = rowsOf(c, chat).at(-1)!;
    expect(last).toMatchObject({ type: "application", notify: false });
    expect(new TextDecoder().decode(last.bytes)).not.toContain("delete");
  });

  it("is refused on the phone of someone who doesn't lead the group", async () => {
    const { annSide, benSide } = await gathered();
    await expect(benSide.remove(annSide.get().messages[0].id)).resolves.toEqual({
      ok: false,
      message: "You can only delete your own messages.",
    });
    expect(annSide.get().messages[0].deleted).toBe(false);
  });

  it("is ignored by every other phone when a member who doesn't lead the group sends one anyway", async () => {
    const { c, chat, ann, ben, cat, annSide, benSide, catSide } = await gathered();
    const target = annSide.get().messages[0].id;
    c.calls.length = 0;
    await sendUnchecked(ben, chat, { k: "delete", target });

    for (const side of [annSide, benSide, catSide]) {
      expect(side.get().messages[0]).toMatchObject({ id: target, deleted: false, removedBy: null, text: "Welcome, everyone" });
    }
    // Each asked the server for Ben's role, was told no, and kept nothing of the removal.
    expect(c.calls.filter((call) => call === "removers").length).toBeGreaterThanOrEqual(2);
    expect(fileOf(ann, chat).removals).toEqual([]);
    expect(fileOf(cat, chat).removals).toEqual([]);
    expect(fileOf(ann, chat).messages[0]).toMatchObject({ deleted: false, text: "Welcome, everyone" });
  });

  it("asks for the leader's role again at the next message when the first read failed", async () => {
    const { chat, ann, a, benSide } = await gathered();
    ann.rolesUnreadable.value = true;
    const again = await a.openConversation(ann.viewer, chat);
    await settled();
    expect(again.get().canRemoveOthers).toBe(false);

    ann.rolesUnreadable.value = false;
    benSide.send("Hello", []);
    await settled();
    expect(again.get().canRemoveOthers).toBe(true);
  });

  it("reads the role again while the chat stays open, so a new leader can remove and a former one can't", async () => {
    const { c, ben, catSide, benSide, annSide } = await gathered();
    expect(benSide.get().canRemoveOthers).toBe(false);

    c.joinGroup(GROUP, BEN, true);
    ben.advance(30_000);
    await settled();
    expect(benSide.get().canRemoveOthers).toBe(true);

    c.joinGroup(GROUP, BEN, false);
    const target = catSide.get().messages[0]?.id ?? annSide.get().messages[0].id;
    expect(await benSide.remove(target)).toMatchObject({ ok: false });
    expect(benSide.get().canRemoveOthers).toBe(false);
  });

  it("still lets a member delete their own message, with no role asked", async () => {
    const { c, annSide, benSide, catSide } = await gathered();
    benSide.send("Oops", []);
    await settled();
    c.calls.length = 0;
    await expect(benSide.remove(benSide.get().messages[1].id)).resolves.toEqual({ ok: true });
    await settled();
    for (const side of [annSide, catSide]) expect(side.get().messages[1]).toMatchObject({ deleted: true, removedBy: null });
    expect(c.calls).not.toContain("removers");
  });

  it("neither applies nor drops a removal while the role can't be read, and settles it at the next catch-up", async () => {
    const { chat, cat, annSide, benSide, catSide } = await gathered();
    benSide.send("Off topic", []);
    await settled();
    const target = annSide.get().messages[1].id;
    cat.rolesUnreadable.value = true;
    await annSide.remove(target);
    await settled();
    expect(benSide.get().messages[1].deleted).toBe(true);
    expect(catSide.get().messages[1]).toMatchObject({ deleted: false, text: "Off topic" });
    expect(fileOf(cat, chat).removals).toEqual([{ target, by: ANN }]);

    cat.rolesUnreadable.value = false;
    await reopened(cat);
    expect(catSide.get().messages[1]).toMatchObject({ deleted: true, removedBy: "leader" });
    expect(fileOf(cat, chat).removals).toEqual([]);
  });

  it("is honoured from the team's lead in the team's chat, and ignored from a team member", async () => {
    const { c, teamChat, cat, benTeam, catTeam } = await serving();
    expect(benTeam.get().title).toBe("Hospitality · Thursday Group");
    expect(benTeam.get().canRemoveOthers).toBe(true);
    expect(catTeam.get().canRemoveOthers).toBe(false);

    await sendUnchecked(cat, teamChat, { k: "delete", target: benTeam.get().messages[0].id });
    expect(benTeam.get().messages[0]).toMatchObject({ deleted: false, text: "Thanks for serving" });

    await expect(benTeam.remove(benTeam.get().messages[1].id)).resolves.toEqual({ ok: true });
    await settled();
    expect(catTeam.get().messages[1]).toMatchObject({ deleted: true, removedBy: "teamLead" });
    void c;
  });

  it("doesn't count a group's leader as the lead of a team in it", async () => {
    const { c, teamChat, a, ann, benTeam } = await serving();
    c.joinTeam(TEAM, ANN);
    await settled();
    const annTeam = await a.openConversation(ann.viewer, teamChat);
    await settled();
    expect(annTeam.get().canRemoveOthers).toBe(false);
    await expect(annTeam.remove(benTeam.get().messages[0].id)).resolves.toMatchObject({ ok: false });
  });

  it("is ignored in a direct message or a chat without asking for anyone's role", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    a.watchMessages(ann.viewer, () => undefined);
    b.watchMessages(ben.viewer, () => undefined);
    const started = await a.startChat(ann.viewer, [BEN], "Carpool");
    if (!started.ok) throw new Error("not started");
    const annSide = await a.openConversation(ann.viewer, started.conversationId);
    annSide.send("Leaving at 8", []);
    await settled();
    await b.openConversation(ben.viewer, started.conversationId);
    await settled();
    c.calls.length = 0;
    await sendUnchecked(ben, started.conversationId, { k: "delete", target: annSide.get().messages[0].id });
    expect(annSide.get().messages[0]).toMatchObject({ deleted: false, text: "Leaving at 8" });
    expect(c.calls).not.toContain("removers");
    expect(fileOf(ann, started.conversationId).removals).toEqual([]);
  });
});

describe("Seen in a group's chat", () => {
  it("shows under the viewer's latest message once the first other person reads it, and lists who has", async () => {
    const { c, chat, ann, annSide, benSide, catSide } = await gathered();
    expect(annSide.get()).toMatchObject({ seenId: null, seenBy: [] });
    const latest = annSide.get().messages[0].id;

    benSide.markRead();
    await settled();
    expect(annSide.get().seenId).toBe(latest);
    expect(annSide.get().seenBy.map((p) => p.name)).toEqual(["Ben Ortiz"]);
    // The read point is one more ciphertext row, never marked for a push.
    const seen = rowsOf(c, chat).at(-1)!;
    expect(seen).toMatchObject({ type: "application", notify: false });
    expect(new TextDecoder().decode(seen.bytes)).not.toContain("seen");

    catSide.markRead();
    await settled();
    expect(annSide.get().seenBy.map((p) => p.name)).toEqual(["Ben Ortiz", "Cat Moss"]);
    // Others see nothing under a message that isn't theirs.
    expect(benSide.get().seenId).toBeNull();

    // The viewer's own second phone reading it is not someone else.
    const second = phone(c, ANN, 5);
    const a2 = second.start();
    await a2.setUpMessages(second.viewer);
    await reopened(ann);
    const other = await a2.openConversation(second.viewer, chat);
    await settled();
    other.markRead();
    await settled();
    expect(annSide.get().seenBy.map((p) => p.name)).toEqual(["Ben Ortiz", "Cat Moss"]);
  });

  it("moves to the viewer's next message, and waits again for its first reader", async () => {
    const { annSide, benSide } = await gathered();
    benSide.markRead();
    await settled();
    annSide.send("One more thing", []);
    await settled();
    expect(annSide.get()).toMatchObject({ seenId: null, seenBy: [] });
    benSide.markRead();
    await settled();
    expect(annSide.get().seenId).toBe(annSide.get().messages[1].id);
  });

  it("counts someone who read a later message as having seen the viewer's", async () => {
    const { annSide, benSide, catSide } = await gathered();
    benSide.send("Thanks", []);
    await settled();
    catSide.markRead();
    await settled();
    expect(annSide.get().seenId).toBe(annSide.get().messages[0].id);
    expect(annSide.get().seenBy.map((p) => p.name)).toEqual(["Cat Moss"]);
  });

  it("sends no Seen in a chat people made, which shows none", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    const started = await a.startChat(ann.viewer, [BEN], "Carpool");
    if (!started.ok) throw new Error("not started");
    const annSide = await a.openConversation(ann.viewer, started.conversationId);
    annSide.send("Leaving at 8", []);
    await settled();
    const benSide = await b.openConversation(ben.viewer, started.conversationId);
    await settled();
    const before = rowsOf(c, started.conversationId).length;
    benSide.markRead();
    await settled();
    expect(rowsOf(c, started.conversationId)).toHaveLength(before);
  });
});

describe("a message from someone who has since left the group", () => {
  it("keeps its sender's name", async () => {
    const { c, annSide, catSide } = await gathered();
    catSide.send("See you all", []);
    await settled();
    c.leaveGroup(GROUP, CAT);
    annSide.send("Bye, Cat", []);
    await settled();
    expect(annSide.get().people.map((p) => p.name)).toEqual(["Ben Ortiz"]);
    expect(annSide.get().former.map((p) => p.name)).toEqual(["Cat Moss"]);
  });
});
