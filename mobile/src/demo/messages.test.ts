import { DELETED_MEMBER } from "@/data/messages/types";
import type { Viewer } from "@/data/types";

import { createDemoBackend } from "./backend";
import {
  createDemoMessages,
  DEMO_CHAT_NAME,
  DEMO_CONVERSATIONS,
  DEMO_DELETED_MEMBER,
  DEMO_FAILING_TEXT,
  demoBackup,
  DEMO_MESSAGES_KEY,
  DEMO_PAGE,
  DEMO_REPLY_TEXT,
  DEMO_RESTORES,
  DEMO_THREAD,
  DEMO_WAITING_MS,
  demoMessages,
  demoSharedChatId,
} from "./messages";
import { DEMO_PEOPLE, SEED_PASSWORD } from "./seedPeople";

const ME = "a0000000-0000-0000-0000-000000000001";
const AVA = "a0000000-0000-0000-0000-000000000101";
const ETHAN = "a0000000-0000-0000-0000-000000000108";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const viewer = { userId: ME } as Viewer;

const NOW = Date.parse("2026-12-16T18:00:00Z");

function setup(blocked: [string, string][] = []) {
  let clock = NOW;
  const pending: { at: number; run: () => void }[] = [];
  const backend = createDemoMessages({
    name: (id) =>
      id === ME
        ? { first_name: "Local", last_name: "Admin" }
        : (DEMO_PEOPLE.find((p) => p.id === id) ?? { first_name: null, last_name: null }),
    photo: (id) => (id === AVA ? "stored-ava" : null),
    accounts: () => [ME, ...DEMO_PEOPLE.filter((p) => p.email).map((p) => p.id)],
    gone: () => false,
    samplePhoto: () => ({ uri: "asset:///photo-1.jpg", w: 1200, h: 900 }),
    blockedBetween: (a, b) => blocked.some(([x, y]) => (x === a && y === b) || (x === b && y === a)),
    now: () => clock,
    later: (run, ms) => {
      const entry = { at: clock + ms, run };
      pending.push(entry);
      return () => {
        const index = pending.indexOf(entry);
        if (index >= 0) pending.splice(index, 1);
      };
    },
  });
  /** Moves the clock on and runs what came due, in order. */
  const advance = (ms: number) => {
    clock += ms;
    for (;;) {
      const due = pending.filter((p) => p.at <= clock).sort((a, b) => a.at - b.at)[0];
      if (!due) return;
      pending.splice(pending.indexOf(due), 1);
      due.run();
    }
  };
  return { backend, advance, pending };
}

afterEach(() => {
  demoMessages.on = true;
});

describe("the demo Messages backend", () => {
  it("keeps people who blocked each other out of new messages and chats", async () => {
    const { backend } = setup([[AVA, ME]]);
    const people = await backend.messageablePeople(viewer);
    expect(people.map((p) => p.id)).not.toContain(AVA);
    expect(await backend.startDirect(viewer, AVA)).toEqual({ ok: false, message: "That person can’t be messaged." });
    expect(await backend.startChat(viewer, [AVA, ETHAN], "")).toEqual({ ok: false, message: "One of those people can’t be added." });
  });

  it("exports every demo conversation, with the deleted member named as one", async () => {
    const { backend } = setup();
    const result = await backend.exportMessages(viewer);
    if (!result.ok) throw new Error(result.message);
    const file = JSON.parse(result.json);
    expect(file.conversations).toHaveLength(Object.keys(DEMO_CONVERSATIONS).length);
    expect(file.conversations.map((c: { title: string }) => c.title)).toContain(DEMO_CHAT_NAME);
    expect(result.json).toContain(DELETED_MEMBER);
    expect(result.json).not.toContain(DEMO_DELETED_MEMBER);
  });

  it("has Messages on, and off once the church's switch is off", async () => {
    const { backend } = setup();
    await expect(backend.messagesEnabled(viewer)).resolves.toBe(true);
    demoMessages.on = false;
    await expect(backend.messagesEnabled(viewer)).resolves.toBe(false);
  });

  it("sets up without a server", async () => {
    await expect(setup().backend.setUpMessages(viewer)).resolves.toEqual({ ok: true });
  });

  it("lists every conversation newest first, whatever group is chosen", async () => {
    const { backend } = setup();
    const rows = await backend.conversations(viewer);
    expect(rows.map((r) => r.id)).toEqual([
      DEMO_CONVERSATIONS.direct,
      DEMO_CONVERSATIONS.chat,
      DEMO_CONVERSATIONS.waiting,
      DEMO_CONVERSATIONS.notJoined,
    ]);
    expect([...rows].sort((a, b) => b.at.localeCompare(a.at))).toEqual(rows);
    // The read takes no group, so switching groups cannot change it.
    expect(await backend.conversations({ ...viewer })).toEqual(rows);
  });

  it("shows each row's title, preview and unread count", async () => {
    const [direct, chat, waiting, notJoined] = await setup().backend.conversations(viewer);
    expect(direct).toMatchObject({ kind: "direct", title: "Ava Sampleton", preview: "See you Thursday.", unread: 3, notJoinedFor: null });
    expect(direct.people[0]).toMatchObject({ id: AVA, firstName: "Ava", photo: "stored-ava", deleted: false });
    expect(chat).toMatchObject({ kind: "chat", title: DEMO_CHAT_NAME, preview: "I have Wednesday.", unread: 0 });
    expect(chat.people.map((p) => p.name)).toEqual(["Noah Sampleton", "Mia Fakeworth", DELETED_MEMBER]);
    expect(waiting).toMatchObject({ title: "Ethan Placeholder", preview: "You: Welcome to the group!" });
    expect(notJoined).toMatchObject({ title: "Grace Testwell", preview: null, notJoinedFor: "Grace" });
  });

  it("leaves the viewer out of their own fixtures", async () => {
    const rows = await setup().backend.conversations({ userId: AVA } as Viewer);
    expect(rows.flatMap((r) => r.people.map((p) => p.id))).not.toContain(AVA);
    expect(rows[0].title).toBe("Noah Sampleton");
  });

  it("opens the direct message with an unread run, a seen message, reactions, an edit and a mention", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    const view = open.get();
    expect(view.messages).toHaveLength(DEMO_PAGE);
    expect(view.hasOlder).toBe(true);
    const firstUnread = view.messages.findIndex((m) => m.id === view.firstUnreadId);
    expect(view.messages.slice(firstUnread).map((m) => m.text)).toEqual(["Thank you!", "Six should be enough.", "See you Thursday."]);
    expect(view.messages.find((m) => m.id === view.seenId)).toMatchObject({ mine: true, text: "I can bring chairs." });
    expect(view.messages.find((m) => m.edited)).toMatchObject({
      text: "Good. Dinner starts at 6:30.",
      reactions: [{ emoji: "👍", count: 1, mine: true, names: ["You"] }],
    });
    expect(view.messages.find((m) => m.mentions.includes(ME))?.text).toBe("@Local Admin can you bring chairs?");
    expect(view.messages.find((m) => m.reactions.some((r) => !r.mine))?.reactions).toEqual([
      { emoji: "❤️", count: 1, mine: false, names: ["Ava"] },
    ]);
    const days = new Set(view.messages.map((m) => m.at.slice(0, 10)));
    expect(days.size).toBeGreaterThan(2);
    open.close();
  });

  it("shows a conversation opened again as it is now, and refuses one the viewer left", async () => {
  const { backend, advance } = setup();
  const chats = await backend.conversations(viewer);
  const chat = chats.find((row) => row.kind === "chat")!;
  const open = await backend.openConversation(viewer, chat.id);
  open.close();
  const other = await backend.openConversation(viewer, chat.id);
  other.send("From the other screen", []);
  advance(1_000);
  await open.resume();
  expect(open.get().messages.at(-1)!.text).toBe(other.get().messages.at(-1)!.text);
  open.close();
  await expect(backend.leaveChat(viewer, chat.id)).resolves.toEqual({ ok: true });
  await expect(open.resume()).rejects.toMatchObject({ refused: true });
});

it("pages thirty older messages in at a time", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    const newest = open.get().messages.map((m) => m.id);
    await open.loadOlder();
    expect(open.get().messages).toHaveLength(DEMO_PAGE * 2);
    expect(open.get().messages.slice(DEMO_PAGE).map((m) => m.id)).toEqual(newest);
    expect(open.get().hasOlder).toBe(true);
    await open.loadOlder();
    expect(open.get().hasOlder).toBe(false);
    open.close();
  });

  it("clears unread when the conversation is read", async () => {
    const { backend } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    open.markRead();
    expect(open.get().firstUnreadId).toBeNull();
    expect((await backend.conversations(viewer))[0].unread).toBe(0);
    open.close();
  });

  it("shows a sent message as Sending, then sent, and tells whoever is watching", async () => {
    const { backend, advance } = setup();
    const onChange = jest.fn();
    const stop = backend.watchMessages(viewer, onChange);
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    const seen = jest.fn();
    open.subscribe(seen);
    open.send("Thursday works.", []);
    expect(open.get().messages.at(-1)).toMatchObject({ text: "Thursday works.", mine: true, status: "sending" });
    advance(300);
    expect(open.get().messages.at(-1)?.status).toBe("sent");
    expect(seen).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect((await backend.conversations(viewer))[0]).toMatchObject({ id: DEMO_CONVERSATIONS.chat, preview: "You: Thursday works." });
    stop();
    open.send("One more.", []);
    expect(onChange).toHaveBeenCalledTimes(2);
    open.close();
  });

  it("answers a message in the direct message a second later, typing first", async () => {
    const { backend, advance } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    open.send("See you then.", []);
    advance(300);
    expect(open.get().typing).toEqual([]);
    advance(600);
    expect(open.get().typing).toEqual(["Ava"]);
    advance(400);
    expect(open.get().typing).toEqual([]);
    expect(open.get().messages.at(-1)).toMatchObject({ senderId: AVA, mine: false, text: DEMO_REPLY_TEXT });
    open.close();
  });

  it("stops typing when the conversation is closed before the answer", async () => {
    const { backend, advance } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    open.send("See you then.", []);
    advance(300);
    advance(600);
    expect(open.get().typing).toEqual(["Ava"]);
    open.close();
    const again = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    expect(again.get().typing).toEqual([]);
    again.close();
  });

  it("fails the scripted message, and a retry sends it once", async () => {
    const { backend, advance } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    open.send(DEMO_FAILING_TEXT, []);
    advance(300);
    const failed = open.get().messages.at(-1)!;
    expect(failed.status).toBe("failed");
    open.retry(failed.id);
    open.retry(failed.id);
    expect(open.get().messages.at(-1)?.status).toBe("sending");
    advance(300);
    const sent = open.get().messages.filter((m) => m.id === failed.id);
    expect(sent).toHaveLength(1);
    expect(sent[0].status).toBe("sent");
    expect(open.get().messages.filter((m) => m.text === DEMO_FAILING_TEXT)).toHaveLength(1);
    open.close();
  });

  it("holds what is written until the other person's phone has set up Messages", async () => {
    const { backend, advance, pending } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.waiting);
    expect(open.get()).toMatchObject({ waitingFor: "Ethan", notJoinedFor: null });
    expect(open.get().messages.map((m) => m.status)).toEqual(["waiting"]);
    open.send("No rush.", []);
    advance(5000);
    expect(open.get().messages.map((m) => m.status)).toEqual(["waiting", "waiting"]);
    expect(pending).toHaveLength(0);
    open.close();
  });

  it("opens a conversation this phone has not been let into with no messages", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.notJoined);
    expect(open.get()).toMatchObject({ notJoinedFor: "Grace", messages: [], waitingFor: null });
    open.close();
  });

  it("shows a deleted member's message in the chat", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    const view = open.get();
    expect(view).toMatchObject({ kind: "chat", name: DEMO_CHAT_NAME, title: DEMO_CHAT_NAME });
    expect(view.people.find((p) => p.id === DEMO_DELETED_MEMBER)).toMatchObject({ name: DELETED_MEMBER, deleted: true, photo: null });
    expect(view.messages.some((m) => m.senderId === DEMO_DELETED_MEMBER)).toBe(true);
    open.close();
  });

  it("has a question answered right after it, one answered after other messages, and a photo, in the chat", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    const messages = open.get().messages;
    const joined = messages.findIndex((m) => m.id === DEMO_THREAD.joined);
    expect(messages[joined + 1].replyTo).toBe(DEMO_THREAD.joined);
    const apart = messages.findIndex((m) => m.id === DEMO_THREAD.apart);
    const answer = messages.findIndex((m) => m.replyTo === DEMO_THREAD.apart);
    expect(answer - apart).toBeGreaterThan(1);
    const withPhoto = messages.find((m) => m.photos.length > 0)!;
    await expect(open.photo(withPhoto.photos[0].id)).resolves.toBe("asset:///photo-1.jpg");
    open.close();
  });

  it("sends photos and a reply, and lists a message of photos alone as Photo", async () => {
    const { backend, advance } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    open.send("", [], { replyTo: DEMO_THREAD.joined, photos: [{ uri: "file:///picked.jpg", w: 10, h: 10 }] });
    advance(300);
    const sent = open.get().messages.at(-1)!;
    expect(sent).toMatchObject({ mine: true, status: "sent", replyTo: DEMO_THREAD.joined, photos: [{ w: 10, h: 10 }] });
    await expect(open.photo(sent.photos[0].id)).resolves.toBe("file:///picked.jpg");
    expect((await backend.conversations(viewer)).find((r) => r.id === DEMO_CONVERSATIONS.chat)?.preview).toBe("You: Photo");
    open.close();
  });

  it("edits and deletes the viewer's own messages only", async () => {
    const { backend } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    const own = open.get().messages.find((m) => m.mine)!;
    const theirs = open.get().messages.find((m) => !m.mine)!;
    await expect(open.edit(own.id, "I’ll take Tuesday and Friday.", [])).resolves.toEqual({ ok: true });
    expect(open.get().messages.find((m) => m.id === own.id)).toMatchObject({ text: "I’ll take Tuesday and Friday.", edited: true });
    await expect(open.edit(theirs.id, "No", [])).resolves.toMatchObject({ ok: false });
    await expect(open.remove(theirs.id)).resolves.toMatchObject({ ok: false });
    await expect(open.remove(own.id)).resolves.toEqual({ ok: true });
    expect(open.get().messages.find((m) => m.id === own.id)).toMatchObject({ text: "", deleted: true });
    await expect(open.edit(own.id, "Back", [])).resolves.toMatchObject({ ok: false });
    open.close();
  });

  it("says Message deleted in the list when the newest message was deleted", async () => {
    const { backend, advance } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.chat);
    open.send("Oops", []);
    advance(300);
    await open.remove(open.get().messages.at(-1)!.id);
    expect((await backend.conversations(viewer))[0].preview).toBe("Message deleted");
    open.close();
  });

  it("adds the viewer's reaction, and removes it when they have that one", async () => {
    const open = await setup().backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    const hearted = open.get().messages.find((m) => m.reactions.some((r) => r.emoji === "❤️"))!;
    await expect(open.react(hearted.id, "❤️")).resolves.toEqual({ ok: true });
    expect(open.get().messages.find((m) => m.id === hearted.id)?.reactions).toEqual([
      { emoji: "❤️", count: 2, mine: true, names: ["Ava", "You"] },
    ]);
    await open.react(hearted.id, "❤️");
    await open.react(hearted.id, "🙏");
    expect(open.get().messages.find((m) => m.id === hearted.id)?.reactions).toEqual([
      { emoji: "❤️", count: 1, mine: false, names: ["Ava"] },
      { emoji: "🙏", count: 1, mine: true, names: ["You"] },
    ]);
    await open.react(hearted.id, "🙏");
    expect(open.get().messages.find((m) => m.id === hearted.id)?.reactions).toHaveLength(1);
    open.close();
  });

  it("lets a send that is on its way land when the conversation closes, with no answer after", async () => {
    const { backend, advance, pending } = setup();
    const open = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    open.send("Bye for now.", []);
    open.close();
    expect(pending).toHaveLength(0);
    advance(5000);
    const again = await backend.openConversation(viewer, DEMO_CONVERSATIONS.direct);
    expect(again.get().messages.at(-1)).toMatchObject({ text: "Bye for now.", status: "sent" });
    again.close();
  });

  it("offers everyone with an account but the viewer, by name", async () => {
    const people = await setup().backend.messageablePeople(viewer);
    expect(people.map((p) => p.id)).not.toContain(ME);
    expect(people).toHaveLength(DEMO_PEOPLE.filter((p) => p.email).length);
    expect(people[0].name).toBe("Amelia Demoski");
    expect(people.every((p) => !p.deleted)).toBe(true);
  });

  it("returns the direct message two people already have, and starts one they don't", async () => {
    const { backend } = setup();
    await expect(backend.startDirect(viewer, AVA)).resolves.toEqual({ ok: true, conversationId: DEMO_CONVERSATIONS.direct });
    const started = await backend.startDirect(viewer, ZOE);
    expect(started.ok).toBe(true);
    await expect(backend.startDirect(viewer, ZOE)).resolves.toEqual(started);
    const rows = await backend.conversations(viewer);
    expect(rows).toHaveLength(5);
    expect(rows.find((r) => started.ok && r.id === started.conversationId)).toMatchObject({ title: "Zoe Dummyfield", preview: null });
    await expect(backend.startDirect(viewer, "d0000000-0000-0000-0000-000000000003")).resolves.toMatchObject({ ok: false });
  });

  it("starts a chat with a name, or its people's first names when it has none", async () => {
    const { backend } = setup();
    const named = await backend.startChat(viewer, [AVA, ZOE], " Carpool ");
    const unnamed = await backend.startChat(viewer, [AVA, ETHAN], "");
    const rows = await backend.conversations(viewer);
    expect(rows.find((r) => named.ok && r.id === named.conversationId)).toMatchObject({ kind: "chat", title: "Carpool" });
    expect(rows.find((r) => unnamed.ok && r.id === unnamed.conversationId)?.title).toBe("Ava, Ethan");
    await expect(backend.startChat(viewer, [], "Empty")).resolves.toMatchObject({ ok: false });
  });

  it("leaves a chat, and refuses to leave a direct message", async () => {
    const { backend } = setup();
    const onChange = jest.fn();
    backend.watchMessages(viewer, onChange);
    await expect(backend.leaveChat(viewer, DEMO_CONVERSATIONS.direct)).resolves.toEqual({
      ok: false,
      message: "Only a chat can be left.",
    });
    await expect(backend.leaveChat(viewer, DEMO_CONVERSATIONS.chat)).resolves.toEqual({ ok: true });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((await backend.conversations(viewer)).map((r) => r.id)).not.toContain(DEMO_CONVERSATIONS.chat);
    await expect(backend.openConversation(viewer, DEMO_CONVERSATIONS.chat)).rejects.toThrow();
  });

  it.each(["signing out", "deleting the account"])("goes back to the fixtures once the person's messages are deleted by %s", async (how) => {
    const { backend } = setup();
    await backend.leaveChat(viewer, DEMO_CONVERSATIONS.chat);
    await backend.startDirect(viewer, ZOE);
    await (how === "signing out" ? backend.leaveMessages(ME, "delete") : backend.forgetMessages(ME));
    expect((await backend.conversations(viewer)).map((r) => r.id)).toEqual(Object.values(DEMO_CONVERSATIONS));
  });

  it("offers to restore the stored backup after signing out with messages deleted, and back in", async () => {
    const { backend } = setup();
    await backend.turnOnBackup(viewer, "key");
    await backend.leaveMessages(ME, "delete");
    await expect(backend.backupStatus(viewer)).resolves.toMatchObject({ state: "off" });
    await expect(backend.backupPrompt(viewer)).resolves.toBe("restoreKey");
    await expect(backend.offerRestoreOnHome(viewer)).resolves.toBe(true);
    await backend.dismissRestoreOnHome(viewer);
    await expect(backend.offerRestoreOnHome(viewer)).resolves.toBe(false);
    await expect(backend.backupPrompt(viewer)).resolves.toBe("restoreKey");
  });

  it("locks what the phone holds at sign-out, and Try again brings it back as it was", async () => {
    const { backend } = setup();
    await expect(backend.signOutChoice(ME)).resolves.toBe("none");
    await backend.turnOnBackup(viewer, "key");
    await backend.leaveChat(viewer, DEMO_CONVERSATIONS.chat);
    await expect(backend.signOutChoice(ME)).resolves.toBe("lock");
    await backend.leaveMessages(ME, "keep");
    await expect(backend.unlockMessages(viewer, false)).resolves.toBe("locked");
    await expect(backend.messagesLock(viewer)).resolves.toBe("locked");
    await expect(backend.offerRestoreOnHome(viewer)).resolves.toBe(false);
    await expect(backend.unlockMessages(viewer, true)).resolves.toBe("open");
    await expect(backend.messagesLock(viewer)).resolves.toBe("open");
    expect((await backend.conversations(viewer)).map((r) => r.id)).not.toContain(DEMO_CONVERSATIONS.chat);
    await expect(backend.backupStatus(viewer)).resolves.toMatchObject({ state: "on" });
  });
});

describe("the demo's group chat and team chat", () => {
  const GROUP = "b0000000-0000-0000-0000-0000000000a1";
  const TEAM = "b0000000-0000-0000-0000-0000000000c1";
  const NOAH = "a0000000-0000-0000-0000-000000000102";

  function shared(more: { groupOn?: boolean; leads?: string[]; members?: string[] } = {}) {
    const state = { groupOn: more.groupOn ?? true, teamOn: true };
    const members = more.members ?? [ME, AVA, NOAH];
    const backend = createDemoMessages({
      name: (id) => (id === ME ? { first_name: "Local", last_name: "Admin" } : (DEMO_PEOPLE.find((p) => p.id === id) ?? { first_name: null, last_name: null })),
      photo: () => null,
      accounts: () => [ME, AVA, NOAH],
      gone: () => false,
      now: () => NOW,
      later: () => () => undefined,
      sharedChats: () => [
        { kind: "group", id: GROUP, title: "Thursday Group", on: state.groupOn, members, leads: more.leads ?? [] },
        { kind: "team", id: TEAM, title: "Hospitality · Thursday Group", on: state.teamOn, members: [ME, AVA], leads: [AVA] },
      ],
    });
    return { backend, state };
  }

  it("lists each under its title, and answers the Group tab and the team page with its conversation", async () => {
    const { backend } = shared();
    const rows = await backend.conversations(viewer);
    expect(rows.find((r) => r.kind === "group")).toMatchObject({ id: demoSharedChatId("group", GROUP), title: "Thursday Group" });
    expect(rows.find((r) => r.kind === "team")).toMatchObject({ title: "Hospitality · Thursday Group" });
    await expect(backend.groupChat(viewer, GROUP)).resolves.toBe(demoSharedChatId("group", GROUP));
    await expect(backend.teamChat(viewer, TEAM)).resolves.toBe(demoSharedChatId("team", TEAM));
  });

  it("offers neither while its switch is off, the church has Messages off, or the viewer isn't in it", async () => {
    const off = shared();
    off.state.groupOn = false;
    off.state.teamOn = false;
    await expect(off.backend.groupChat(viewer, GROUP)).resolves.toBeNull();
    await expect(off.backend.teamChat(viewer, TEAM)).resolves.toBeNull();
    expect((await off.backend.conversations(viewer)).some((r) => r.kind === "group" || r.kind === "team")).toBe(false);
    // Back on, with what was in it.
    off.state.groupOn = true;
    await expect(off.backend.groupChat(viewer, GROUP)).resolves.not.toBeNull();

    demoMessages.on = false;
    await expect(shared().backend.groupChat(viewer, GROUP)).resolves.toBeNull();
    demoMessages.on = true;
    await expect(shared({ members: [AVA, NOAH] }).backend.groupChat(viewer, GROUP)).resolves.toBeNull();
  });

  it("opens the group chat joined late, with a message a leader removed and Seen by two people under the viewer's latest", async () => {
    const { backend } = shared();
    const open = await backend.openConversation(viewer, demoSharedChatId("group", GROUP));
    const view = open.get();
    expect(view).toMatchObject({ kind: "group", joinedLate: true, canRemoveOthers: false });
    expect(view.messages.some((m) => m.deleted && m.removedBy === "leader")).toBe(true);
    const latest = view.messages.filter((m) => m.mine).at(-1)!;
    expect(view.seenId).toBe(latest.id);
    expect(view.seenBy).toHaveLength(2);
    // A new message is the latest, and nobody has read it yet.
    open.send("See you then", []);
    expect(open.get()).toMatchObject({ seenId: null, seenBy: [] });
  });

  it("lets a leader remove someone else's message, and refuses a member", async () => {
    const leader = shared({ leads: [ME] });
    const led = await leader.backend.openConversation(viewer, demoSharedChatId("group", GROUP));
    expect(led.get().canRemoveOthers).toBe(true);
    const theirs = led.get().messages.find((m) => !m.mine && !m.deleted)!;
    await expect(led.remove(theirs.id)).resolves.toEqual({ ok: true });
    expect(led.get().messages.find((m) => m.id === theirs.id)).toMatchObject({ deleted: true, removedBy: "leader" });

    const member = await shared().backend.openConversation(viewer, demoSharedChatId("group", GROUP));
    const other = member.get().messages.find((m) => !m.mine && !m.deleted)!;
    await expect(member.remove(other.id)).resolves.toMatchObject({ ok: false });
  });

  it("takes no change through a chat left open after its switch went off", async () => {
    const { backend, state } = shared({ leads: [ME] });
    const open = await backend.openConversation(viewer, demoSharedChatId("group", GROUP));
    const before = open.get().messages.length;
    const mine = open.get().messages.find((m) => m.mine && !m.deleted)!;
    const theirs = open.get().messages.find((m) => !m.mine && !m.deleted)!;
    state.groupOn = false;

    open.send("Still here?", []);
    expect(open.get().messages).toHaveLength(before);
    await expect(open.edit(mine.id, "Changed", [])).resolves.toMatchObject({ ok: false });
    await expect(open.remove(theirs.id)).resolves.toMatchObject({ ok: false });
    await expect(open.react(theirs.id, "👍")).resolves.toMatchObject({ ok: false });
    expect(open.get().messages.find((m) => m.id === theirs.id)).toMatchObject({ deleted: false });
  });

  it("still names someone who wrote in the group chat and has since left the group", async () => {
    const members = [ME, AVA, NOAH];
    const { backend } = shared({ members });
    const open = await backend.openConversation(viewer, demoSharedChatId("group", GROUP));
    expect(open.get().former).toEqual([]);
    members.splice(members.indexOf(AVA), 1);
    const view = (await backend.openConversation(viewer, demoSharedChatId("group", GROUP))).get();
    expect(view.people.map((p) => p.id)).toEqual([NOAH]);
    expect(view.former.map((p) => p.id)).toEqual([AVA]);
    expect(view.messages.some((m) => m.senderId === AVA)).toBe(true);
  });

  it("gives groups whose ids end alike a chat each", () => {
    const added = "c1000000-0000-0000-0000-000000000001";
    const approved = "c3000000-0000-0000-0000-000000000001";
    expect(demoSharedChatId("group", added)).not.toBe(demoSharedChatId("group", approved));
    expect(demoSharedChatId("group", added)).not.toBe(demoSharedChatId("team", added));
    expect(demoSharedChatId("group", added)).toBe(demoSharedChatId("group", added));
  });

  it("can't be left", async () => {
    const { backend } = shared();
    await expect(backend.leaveChat(viewer, demoSharedChatId("group", GROUP))).resolves.toEqual({ ok: false, message: "Only a chat can be left." });
  });
});

describe("the demo's event chats", () => {
  const POTLUCK = "e0000000-0000-0000-0000-000000000003";
  const PICNIC = "e0000000-0000-0000-0000-00000000000a";
  const CLEANUP = "e0000000-0000-0000-0000-00000000000f";
  const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
  const GROUP_B = "c0000000-0000-0000-0000-00000000000b";

  async function signedIn(email: string) {
    const backend = createDemoBackend();
    await backend.auth.signInWithPassword({ email, password: SEED_PASSWORD });
    return { backend, viewer: (await backend.viewer())! };
  }

  it("take in a member with their Maybe, with nothing from before, and let them out with Can't go", async () => {
    const { backend, viewer: henry } = await signedIn("henry.mockingham@example.test");
    await expect(backend.eventChat(henry, POTLUCK)).resolves.toBeNull();
    const { event } = (await backend.event(henry, GROUP_A, POTLUCK, null))!;
    await backend.setReply(henry, event, "maybe");
    const id = await backend.eventChat(henry, POTLUCK);
    expect(id).toBe(demoSharedChatId("event", POTLUCK));
    const opened = (await backend.openConversation(henry, id!)).get();
    expect(opened).toMatchObject({ kind: "event", joinedLate: true, messages: [], canRemoveOthers: false, closed: false });
    expect(opened.title).toMatch(/^Potluck Dinner · /);
    await backend.setReply(henry, event, "no");
    await expect(backend.eventChat(henry, POTLUCK)).resolves.toBeNull();
    expect((await backend.conversations(henry)).some((r) => r.id === id)).toBe(false);
  });

  it("hold a host with no answer, who removes a message, until the switch or the names go off", async () => {
    const { backend, viewer: zoe } = await signedIn("zoe.dummyfield@example.test");
    const open = await backend.openConversation(zoe, (await backend.eventChat(zoe, PICNIC))!);
    const theirs = open.get().messages.find((m) => !m.mine && !m.deleted)!;
    await expect(open.remove(theirs.id)).resolves.toEqual({ ok: true });
    expect(open.get().messages.find((m) => m.id === theirs.id)).toMatchObject({ deleted: true, removedBy: "host" });
    await backend.saveEvent(zoe, GROUP_B, PICNIC, { show_attendee_list: false });
    await expect(backend.eventChat(zoe, PICNIC)).resolves.toBeNull();
    await backend.saveEvent(zoe, GROUP_B, PICNIC, { show_attendee_list: true });
    await expect(backend.eventChat(zoe, PICNIC)).resolves.not.toBeNull();
  });

  it("can only be read a week after the event", async () => {
    const { backend, viewer: zoe } = await signedIn("zoe.dummyfield@example.test");
    const open = await backend.openConversation(zoe, (await backend.eventChat(zoe, CLEANUP))!);
    const before = open.get();
    expect(before).toMatchObject({ closed: true, canRemoveOthers: false });
    expect(before.messages.length).toBeGreaterThan(0);
    open.send("Too late", []);
    await expect(open.react(before.messages[0].id, "👍")).resolves.toMatchObject({ ok: false });
    expect(open.get().messages).toEqual(before.messages);
  });
});

describe("the demo backup", () => {
  afterEach(() => Object.assign(demoBackup, { stored: null, passkey: "works" }));

  it("never replaces a stored backup before Start fresh", async () => {
    const { backend } = setup();
    demoBackup.stored = "key";
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "off", passkeys: 0, stored: "key" });
    await expect(backend.turnOnBackup(viewer, "passkey")).resolves.toMatchObject({ ok: false, why: "stored", stored: { opens: "key", fresh: false } });
    await expect(backend.restoreBackup(viewer, DEMO_MESSAGES_KEY)).resolves.toEqual({ ok: true });
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "on", passkeys: 0 });
  });

  it("restores only while a backup is stored", async () => {
    const { backend } = setup();
    await backend.turnOnBackup(viewer, "key");
    await expect(backend.restoreBackup(viewer, DEMO_MESSAGES_KEY)).resolves.toEqual({ ok: true });
    await expect(backend.restoreWithPasskey(viewer)).resolves.toEqual({ ok: false, why: "needs_key" });
    await backend.turnOffBackup(viewer);
    await expect(backend.restoreBackup(viewer, DEMO_MESSAGES_KEY)).resolves.toMatchObject({ ok: false, why: "failed" });
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "off", passkeys: 0 });
  });

  it("changes nothing when backup is already on", async () => {
    const { backend } = setup();
    await backend.turnOnBackup(viewer, "key");
    await expect(backend.turnOnBackup(viewer, "passkey")).resolves.toEqual({ ok: false, why: "already", stored: true });
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "on", passkeys: 0 });
  });

  it("opens with the passkey or the key once turned on with a passkey", async () => {
    const { backend } = setup();
    await backend.turnOnBackup(viewer, "passkey");
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "on", passkeys: 1 });
    await backend.leaveMessages(ME, "delete");
    await expect(backend.backupPrompt(viewer)).resolves.toBe("restore");
    await expect(backend.restoreWithPasskey(viewer)).resolves.toEqual({ ok: true });
    const held = await backend.backupKey(viewer);
    await expect(backend.restoreBackup(viewer, held.ok ? held.key : "")).resolves.toEqual({ ok: true });
  });

  it("gives the restore flow's member a stored backup, and no answer when he turns backup on after Start fresh", async () => {
    const { backend, advance } = setup();
    const oliver = { ...viewer, userId: DEMO_RESTORES };
    await expect(backend.backupPrompt(oliver)).resolves.toBe("restore");
    await backend.startFresh(oliver);
    await expect(backend.backupPrompt(oliver)).resolves.toBe("offer");
    const asked = await backend.turnOnBackup(oliver, "passkey");
    expect(asked).toMatchObject({ ok: false, why: "stored", stored: { opens: "passkey", fresh: true } });
    await expect(backend.turnOnBackup(oliver, "passkey", !asked.ok && asked.why === "stored" ? asked.stored.keyId : "")).resolves.toMatchObject({
      ok: true,
      stored: false,
    });
    await expect(backend.backupStatus(oliver)).resolves.toEqual({ state: "waiting", passkeys: 1 });
    advance(DEMO_WAITING_MS);
    await expect(backend.backupStatus(oliver)).resolves.toEqual({ state: "on", passkeys: 1 });
    await expect(backend.backupPrompt(viewer)).resolves.toBe("offer");
  });

  it.each([
    ["declined", { ok: false, why: "declined" }],
    ["needs_key", { ok: false, why: "needs_key" }],
    ["try_again", { ok: false, why: "needs_key" }],
    ["offline", { ok: false, why: "failed", message: "Couldn’t turn on backup. Check your connection and try again." }],
  ] as const)("a passkey that is %s leaves backup off", async (passkey, outcome) => {
    const { backend } = setup();
    demoBackup.passkey = passkey;
    await expect(backend.turnOnBackup(viewer, "passkey")).resolves.toEqual(outcome);
    await expect(backend.backupStatus(viewer)).resolves.toEqual({ state: "off", passkeys: 0 });
  });
});
