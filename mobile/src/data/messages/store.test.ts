import type { Body } from "./content";
import { createMessageFiles, memoryFolder } from "./files";
import {
  addOwn,
  applyBody,
  applyRemoval,
  applyRemovals,
  emptyConversation,
  firstUnreadId,
  isClosed,
  markAllRead,
  markSent,
  parseConversation,
  seenBy,
  seenId,
  setStatus,
  toChatMessage,
  unreadCount,
  unsent,
} from "./store";

const ME = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CONVERSATION = "c0000000-0000-4000-8000-000000000003";
const id = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (n: number) => new Date(Date.UTC(2026, 11, 16, 12, n)).toISOString();

function withMessages() {
  const file = emptyConversation("direct", at(0));
  applyBody(file, { id: id(1), sender: BEN, at: at(1), seq: 3 }, { k: "text", text: "One", mentions: [] });
  applyBody(file, { id: id(2), sender: ME, at: at(2), seq: 4 }, { k: "text", text: "Two", mentions: [] });
  applyBody(file, { id: id(3), sender: BEN, at: at(3), seq: 6 }, { k: "text", text: "Three", mentions: [ME] });
  return file;
}

describe("the messages a phone keeps", () => {
  it("keeps sent messages in the server's order, with unsent ones after them", () => {
    const file = withMessages();
    addOwn(file, id(9), ME, "Not sent yet", [], at(9));
    applyBody(file, { id: id(4), sender: BEN, at: at(4), seq: 5 }, { k: "text", text: "Late arrival", mentions: [] });
    expect(file.messages.map((m) => m.text)).toEqual(["One", "Two", "Late arrival", "Three", "Not sent yet"]);
    expect(unsent(file).map((m) => m.id)).toEqual([id(9)]);

    expect(markSent(file, id(9), 7, at(10))).toBe(true);
    expect(markSent(file, id(9), 7, at(10))).toBe(false);
    expect(file.messages[4]).toMatchObject({ seq: 7, status: "sent", at: at(10) });
    expect(unsent(file)).toEqual([]);
  });

  it("takes the same row once", () => {
    const file = withMessages();
    expect(applyBody(file, { id: id(1), sender: BEN, at: at(1), seq: 3 }, { k: "text", text: "One", mentions: [] })).toBe(false);
    expect(file.messages).toHaveLength(3);
  });

  it("lets only a message's sender edit or delete it", () => {
    const file = withMessages();
    expect(applyBody(file, { id: id(5), sender: BEN, at: at(5), seq: 7 }, { k: "edit", target: id(2), text: "Hacked", mentions: [] })).toBe(false);
    expect(applyBody(file, { id: id(6), sender: BEN, at: at(5), seq: 8 }, { k: "delete", target: id(2) })).toBe(false);
    expect(file.messages[1]).toMatchObject({ text: "Two", edited: false, deleted: false });

    expect(applyBody(file, { id: id(7), sender: ME, at: at(6), seq: 9 }, { k: "edit", target: id(2), text: "Two!", mentions: [BEN] })).toBe(true);
    expect(file.messages[1]).toMatchObject({ text: "Two!", mentions: [BEN], edited: true });
    expect(applyBody(file, { id: id(8), sender: ME, at: at(7), seq: 10 }, { k: "delete", target: id(2) })).toBe(true);
    expect(file.messages[1]).toMatchObject({ text: "", deleted: true, reactions: {} });
    expect(applyBody(file, { id: id(10), sender: ME, at: at(8), seq: 11 }, { k: "edit", target: id(2), text: "Back", mentions: [] })).toBe(false);
  });

  it("ends on the edit the server stored last, whatever order the edits arrive in", () => {
    const file = withMessages();
    const edit = (n: number, seq: number, text: string) =>
      applyBody(file, { id: id(n), sender: ME, at: at(n), seq }, { k: "edit", target: id(2), text, mentions: [] });
    expect(edit(5, 21, "Newer")).toBe(true);
    expect(edit(6, 20, "Older")).toBe(false);
    expect(file.messages[1]).toMatchObject({ text: "Newer", edited: true });
    expect(edit(7, 22, "Newest")).toBe(true);
    expect(file.messages[1].text).toBe("Newest");
    // Kept in the saved file, so an older edit fetched after a restart still loses.
    const reread = parseConversation(JSON.stringify(file))!;
    expect(applyBody(reread, { id: id(8), sender: ME, at: at(8), seq: 21 }, { k: "edit", target: id(2), text: "Older", mentions: [] })).toBe(false);
    expect(reread.messages[1].text).toBe("Newest");
  });

  it("counts one reaction a person per emoji, and takes it back", () => {
    const file = withMessages();
    const react = (sender: string, on: boolean, seq: number) =>
      applyBody(file, { id: id(20 + seq), sender, at: at(5), seq }, { k: "reaction", target: id(1), emoji: "👍", on });
    expect(react(ME, true, 7)).toBe(true);
    expect(react(ME, true, 8)).toBe(false);
    expect(react(BEN, true, 9)).toBe(true);
    const shown = toChatMessage(file.messages[0], ME, (person) => (person === ME ? "You" : "Ben Ortiz"));
    expect(shown.reactions).toEqual([{ emoji: "👍", count: 2, mine: true, names: ["You", "Ben Ortiz"] }]);
    expect(react(ME, false, 10)).toBe(true);
    expect(react(BEN, false, 11)).toBe(true);
    expect(file.messages[0].reactions).toEqual({});
  });

  it("counts unread on the phone: other people's messages after the read point", () => {
    const file = withMessages();
    expect(unreadCount(file, ME)).toBe(2);
    expect(firstUnreadId(file, ME)).toBe(id(1));
    expect(markAllRead(file, ME)).toEqual({ changed: true, newestOther: id(3) });
    expect(unreadCount(file, ME)).toBe(0);
    expect(firstUnreadId(file, ME)).toBeNull();
    expect(markAllRead(file, ME)).toEqual({ changed: false, newestOther: id(3) });
  });

  it("shows Seen on the viewer's newest message at or before what the other person read", () => {
    const file = withMessages();
    expect(seenId(file, ME)).toBeNull();
    applyBody(file, { id: id(30), sender: BEN, at: at(5), seq: 7 }, { k: "seen", target: id(1) });
    expect(seenId(file, ME)).toBeNull();
    applyBody(file, { id: id(31), sender: BEN, at: at(6), seq: 8 }, { k: "seen", target: id(3) });
    expect(seenId(file, ME)).toBe(id(2));
    expect(seenId({ ...file, kind: "chat" }, ME)).toBeNull();
  });

  it("names a chat, and never a direct message", () => {
    const chat = emptyConversation("chat", at(0));
    expect(applyBody(chat, { id: id(1), sender: BEN, at: at(1), seq: 1 }, { k: "name", name: "Meal train" })).toBe(true);
    expect(chat.name).toBe("Meal train");
    const direct = emptyConversation("direct", at(0));
    expect(applyBody(direct, { id: id(1), sender: BEN, at: at(1), seq: 1 }, { k: "name", name: "Renamed" })).toBe(false);
    expect(direct.name).toBeNull();
  });

  it("moves an unsent message between sending, waiting and failed, and leaves a sent one alone", () => {
    const file = withMessages();
    addOwn(file, id(9), ME, "Hold on", [], at(9));
    expect(setStatus(file, id(9), "waiting")).toBe(true);
    expect(unsent(file)).toHaveLength(1);
    expect(setStatus(file, id(9), "failed")).toBe(true);
    expect(unsent(file)).toEqual([]);
    expect(setStatus(file, id(2), "failed")).toBe(false);
  });
});

describe("a message a church admin removed", () => {
  it("loses its text, mentions and reactions, and stops counting as unread", () => {
    const file = withMessages();
    applyBody(file, { id: id(4), sender: ME, at: at(4), seq: 7 }, { k: "reaction", target: id(3), emoji: "👍", on: true });
    expect(unreadCount(file, ME)).toBe(2);

    expect(applyRemovals(file, [id(3)])).toBe(true);
    expect(file.messages[2]).toMatchObject({ text: "", mentions: [], reactions: {}, removedByChurch: true, deleted: false });
    expect(toChatMessage(file.messages[2], ME, () => "Ben")).toMatchObject({ text: "", removedByChurch: true, reactions: [] });
    expect(toChatMessage(file.messages[0], ME, () => "Ben").removedByChurch).toBe(false);
    expect(unreadCount(file, ME)).toBe(1);
    expect(applyRemovals(file, [id(3)])).toBe(false);
  });

  it("takes no edit, delete or reaction afterwards, from its sender or anyone", () => {
    const file = withMessages();
    applyRemovals(file, [id(1)]);
    expect(applyBody(file, { id: id(5), sender: BEN, at: at(5), seq: 7 }, { k: "edit", target: id(1), text: "Back again", mentions: [] })).toBe(false);
    expect(applyBody(file, { id: id(6), sender: BEN, at: at(5), seq: 8 }, { k: "delete", target: id(1) })).toBe(false);
    expect(applyBody(file, { id: id(7), sender: ME, at: at(5), seq: 9 }, { k: "reaction", target: id(1), emoji: "👍", on: true })).toBe(false);
    expect(file.messages[0]).toMatchObject({ text: "", edited: false, deleted: false, reactions: {}, removedByChurch: true });
  });

  it("is hidden when it reaches this phone after the removal did", () => {
    const file = emptyConversation("direct", at(0));
    expect(applyRemovals(file, [id(1)])).toBe(false);
    applyBody(file, { id: id(1), sender: BEN, at: at(1), seq: 3 }, { k: "text", text: "One", mentions: [ME] });
    expect(file.messages[0]).toMatchObject({ text: "", mentions: [], removedByChurch: true });
  });

  it("loses its photos, and lists this phone's copies to remove, whichever of the message and the removal arrives first", () => {
    const photo = (n: number) => ({ path: `org/messages/${CONVERSATION}/${id(n)}`, key: "a2V5", w: 10, h: 10 });
    const first = withMessages();
    applyBody(first, { id: id(4), sender: BEN, at: at(4), seq: 7 }, { k: "text", text: "Dinner", mentions: [], photos: [photo(20), photo(21)] });
    expect(first.messages[3].photos).toHaveLength(2);
    expect(applyRemovals(first, [id(4)])).toBe(true);
    expect(first.messages[3]).toMatchObject({ text: "", removedByChurch: true });
    expect(first.messages[3].photos).toBeUndefined();
    expect(first.dropped).toEqual([id(20), id(21)]);
    expect(toChatMessage(first.messages[3], ME, () => "Ben").photos).toEqual([]);

    const later = withMessages();
    applyRemovals(later, [id(4)]);
    applyBody(later, { id: id(4), sender: BEN, at: at(4), seq: 7 }, { k: "text", text: "Dinner", mentions: [], replyTo: id(1), photos: [photo(20)] });
    expect(later.messages[3]).toMatchObject({ text: "", removedByChurch: true, replyTo: id(1) });
    expect(later.messages[3].photos).toBeUndefined();
    expect(later.dropped).toEqual([id(20)]);
  });

  it("is never made by anything a person's phone sends", () => {
    const bodies: Body[] = [
      { k: "text", text: "Removed by the church", mentions: [] },
      { k: "edit", target: id(1), text: "", mentions: [] },
      { k: "delete", target: id(1) },
      { k: "reaction", target: id(1), emoji: "removedByChurch", on: true },
      { k: "seen", target: id(1) },
      { k: "name", name: "Removed by the church" },
      { k: "typing" },
    ];
    for (const sender of [BEN, ME]) {
      const file = withMessages();
      bodies.forEach((body, n) => applyBody(file, { id: id(20 + n), sender, at: at(5), seq: 10 + n }, body));
      expect(file.removed).toEqual([]);
      expect(file.messages.some((m) => m.removedByChurch)).toBe(false);
    }
  });

  it("stays removed in the saved file, and a file saved before removals existed still reads", () => {
    const file = withMessages();
    applyRemovals(file, [id(2), id(8)]);
    const read = parseConversation(JSON.stringify(file))!;
    expect(read.removed).toEqual([id(2), id(8)]);
    expect(read.messages[1].removedByChurch).toBe(true);

    const { removed: _removed, ...before } = withMessages();
    const old = parseConversation(JSON.stringify(before))!;
    expect(old.removed).toEqual([]);
    expect(old.messages.map((m) => m.text)).toEqual(["One", "Two", "Three"]);
    expect(parseConversation(JSON.stringify({ ...before, removed: [id(1), 7, null] }))!.removed).toEqual([id(1)]);
  });
});

describe("the files", () => {
  it("writes one file per conversation under the person's folder, and reads it back", async () => {
    const folder = memoryFolder();
    const files = createMessageFiles(folder, ME);
    const file = withMessages();
    await files.saveConversation(CONVERSATION, file);
    expect([...folder.files.keys()]).toEqual([`${ME}/${CONVERSATION}.json`]);
    expect(await files.conversation(CONVERSATION)).toEqual(file);
    expect(files.storePath()).toBe(`/support/messages/${ME}/device.store`);

    await files.removeConversation(CONVERSATION);
    expect(await files.conversation(CONVERSATION)).toBeNull();
  });

  it("deletes everything of one person and nothing of another", async () => {
    const folder = memoryFolder();
    await createMessageFiles(folder, ME).saveDevice({ deviceId: id(1), registered: true });
    await createMessageFiles(folder, BEN).saveDevice({ deviceId: id(2), registered: true });
    await createMessageFiles(folder, ME).wipe();
    expect([...folder.files.keys()]).toEqual([`${BEN}/device.json`]);
  });

  it("refuses a name that isn't an id, so no path is built from what a person typed", () => {
    const folder = memoryFolder();
    expect(() => createMessageFiles(folder, "../other")).toThrow();
    expect(() => createMessageFiles(folder, ME).saveConversation("../x", withMessages())).toThrow();
  });

  it("reads a file it didn't write, or a damaged one, as nothing", () => {
    expect(parseConversation(null)).toBeNull();
    expect(parseConversation("{")).toBeNull();
    expect(parseConversation(JSON.stringify({ v: 2, kind: "direct" }))).toBeNull();
    expect(parseConversation(JSON.stringify({ ...withMessages(), messages: [{ id: 1 }] }))).toBeNull();
  });

  it("keeps a staged commit's request and the known devices, and drops what doesn't read as one", () => {
    const request = { epoch: 2, commit: "\\x01", welcome: null, welcomeDeviceIds: [], settles: ["s"] };
    const file = {
      ...withMessages(),
      group: { groupId: "\\x67", epoch: 2, staged: true, unanswered: request },
      devices: { d1: { p: "p1" }, d2: { p: "p2", gone: true }, d3: { nope: 1 } },
      devicesStale: true,
    };
    const parsed = parseConversation(JSON.stringify(file))!;
    expect(parsed.group.unanswered).toEqual(request);
    expect(parsed.devices).toEqual({ d1: { p: "p1" }, d2: { p: "p2", gone: true } });
    expect(parsed.devicesStale).toBe(true);

    const unstaged = parseConversation(JSON.stringify({ ...file, group: { ...file.group, staged: false } }))!;
    expect(unstaged.group.unanswered).toBeNull();
    const broken = parseConversation(JSON.stringify({ ...file, group: { ...file.group, unanswered: { epoch: "2" } } }))!;
    expect(broken.group.unanswered).toBeNull();
  });
});

describe("a group's or team's chat on the phone", () => {
  const CAT = "c0000000-0000-4000-8000-000000000009";

  function chat(kind: "group" | "team" | "event" = "group") {
    const file = emptyConversation(kind, at(0));
    applyBody(file, { id: id(1), sender: BEN, at: at(1), seq: 3 }, { k: "text", text: "One", mentions: [] });
    applyBody(file, { id: id(2), sender: ME, at: at(2), seq: 4 }, { k: "text", text: "Two", mentions: [] });
    return file;
  }

  it("changes nothing for a delete from someone who didn't write the message, and keeps it to be confirmed", () => {
    const file = chat();
    expect(applyBody(file, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) })).toBe(false);
    expect(file.messages[0]).toMatchObject({ text: "One", deleted: false });
    expect(file.removals).toEqual([{ target: id(1), by: CAT }]);
    // The same person's second try is the same removal.
    applyBody(file, { id: id(6), sender: CAT, at: at(6), seq: 6 }, { k: "delete", target: id(1) });
    expect(file.removals).toHaveLength(1);
  });

  it("keeps no removal in a direct message or a chat", () => {
    for (const kind of ["direct", "chat"] as const) {
      const file = emptyConversation(kind, at(0));
      applyBody(file, { id: id(1), sender: BEN, at: at(1), seq: 3 }, { k: "text", text: "One", mentions: [] });
      expect(applyBody(file, { id: id(5), sender: ME, at: at(5), seq: 5 }, { k: "delete", target: id(1) })).toBe(false);
      expect(file.removals).toEqual([]);
      expect(file.messages[0].deleted).toBe(false);
    }
  });

  it("applies a confirmed removal as the leader's, the team lead's or the host's, and drops a refused one untouched", () => {
    const group = chat();
    applyBody(group, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) });
    expect(applyRemoval(group, group.removals[0], true)).toBe(true);
    expect(group.messages[0]).toMatchObject({ deleted: true, text: "", removedBy: "leader" });
    expect(group.removals).toEqual([]);
    expect(toChatMessage(group.messages[0], ME, () => "x").removedBy).toBe("leader");

    const team = chat("team");
    applyBody(team, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) });
    applyRemoval(team, team.removals[0], true);
    expect(team.messages[0].removedBy).toBe("teamLead");

    const event = chat("event");
    applyBody(event, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) });
    applyRemoval(event, event.removals[0], true);
    expect(event.messages[0].removedBy).toBe("host");

    const refused = chat();
    applyBody(refused, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) });
    expect(applyRemoval(refused, refused.removals[0], false)).toBe(false);
    expect(refused.messages[0]).toMatchObject({ deleted: false, text: "One" });
    expect(refused.removals).toEqual([]);
  });

  it("marks the photos of a removed message for removal from the phone", () => {
    const file = chat();
    const path = `0f000000-0000-4000-8000-000000000001/messages/${CONVERSATION}/${id(70)}`;
    applyBody(file, { id: id(7), sender: BEN, at: at(7), seq: 7 }, { k: "text", text: "", mentions: [], photos: [{ path, key: "k", w: 1, h: 1 }] });
    applyRemoval(file, { target: id(7), by: CAT }, true);
    expect(file.dropped).toEqual([id(70)]);
  });

  it("shows Seen on the viewer's latest message once anyone else has read up to it, and says who", () => {
    const file = chat();
    expect(seenId(file, ME)).toBeNull();
    // The viewer's own other phone is not someone else.
    applyBody(file, { id: id(5), sender: ME, at: at(5), seq: 5 }, { k: "seen", target: id(2) });
    expect(seenBy(file, ME)).toEqual([]);
    // Read only as far as the message before it.
    applyBody(file, { id: id(6), sender: CAT, at: at(6), seq: 6 }, { k: "seen", target: id(1) });
    expect(seenId(file, ME)).toBeNull();
    applyBody(file, { id: id(7), sender: BEN, at: at(7), seq: 7 }, { k: "seen", target: id(2) });
    expect(seenId(file, ME)).toBe(id(2));
    expect(seenBy(file, ME)).toEqual([BEN]);
  });

  it("says nobody has seen anything in a direct message or a chat through the group's list", () => {
    const file = withMessages();
    applyBody(file, { id: id(7), sender: BEN, at: at(7), seq: 7 }, { k: "seen", target: id(2) });
    expect(seenBy(file, ME)).toEqual([]);
    expect(seenId(file, ME)).toBe(id(2));
  });

  it("reads back its kind, whose chat it is, waiting removals and who removed a message", () => {
    const file = chat("team");
    file.of = id(40);
    applyBody(file, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(2) });
    applyRemoval(file, { target: id(1), by: CAT }, true);
    const read = parseConversation(JSON.stringify(file))!;
    expect(read).toMatchObject({ kind: "team", of: id(40), removals: [{ target: id(2), by: CAT }] });
    expect(read.messages[0].removedBy).toBe("teamLead");
    // A removal or an owner that isn't an id is dropped, never trusted.
    const bad = parseConversation(JSON.stringify({ ...file, of: "x", removals: [{ target: "x", by: CAT }, null] }))!;
    expect(bad).toMatchObject({ of: null, removals: [] });
  });

  it("reads back who removed a message from an event's chat, when it closes and where the person's stay began", () => {
    const file = chat("event");
    file.closesAt = "2026-12-23T12:00:00+00:00";
    file.since = 2;
    applyBody(file, { id: id(5), sender: CAT, at: at(5), seq: 5 }, { k: "delete", target: id(1) });
    applyRemoval(file, file.removals[0], true);
    const read = parseConversation(JSON.stringify(file))!;
    expect(read).toMatchObject({ kind: "event", closesAt: "2026-12-23T12:00:00+00:00", since: 2 });
    expect(read.messages[0].removedBy).toBe("host");
    expect(isClosed(read, new Date("2026-12-23T12:00:00Z"))).toBe(true);
    // What isn't a time or a number is dropped, never trusted.
    expect(parseConversation(JSON.stringify({ ...file, closesAt: "soon", since: "2" }))).toMatchObject({ closesAt: null, since: 0 });
  });
});
