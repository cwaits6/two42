import { DELETED_MEMBER } from "@/data/messages/types";
import type { Viewer } from "@/data/types";

import {
  createDemoMessages,
  DEMO_CHAT_NAME,
  DEMO_CONVERSATIONS,
  DEMO_DELETED_MEMBER,
  DEMO_FAILING_TEXT,
  DEMO_PAGE,
  DEMO_REPLY_TEXT,
  DEMO_THREAD,
  demoMessages,
} from "./messages";
import { DEMO_PEOPLE } from "./seedPeople";

const ME = "a0000000-0000-0000-0000-000000000001";
const AVA = "a0000000-0000-0000-0000-000000000101";
const ETHAN = "a0000000-0000-0000-0000-000000000108";
const ZOE = "a0000000-0000-0000-0000-000000000116";
const viewer = { userId: ME } as Viewer;

const NOW = Date.parse("2026-12-16T18:00:00Z");

function setup() {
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

  it("goes back to the fixtures once the person's messages are forgotten", async () => {
    const { backend } = setup();
    await backend.leaveChat(viewer, DEMO_CONVERSATIONS.chat);
    await backend.startDirect(viewer, ZOE);
    await backend.forgetMessages(ME);
    expect((await backend.conversations(viewer)).map((r) => r.id)).toEqual(Object.values(DEMO_CONVERSATIONS));
  });
});
