import { messagesExport, MESSAGES_EXPORT_NOTE, type ExportSource } from "./export";
import { fakeChurch, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";

const NAMES: Record<string, string> = { [ANN]: "You", [BEN]: "Ben Ortiz", [CAT]: "Deleted member" };
const nameOf = (id: string) => NAMES[id] ?? "Name unavailable";

const message = (over: Partial<ExportSource["messages"][number]>): ExportSource["messages"][number] => ({
  sender: BEN,
  text: "Hello",
  mentions: [],
  at: "2026-12-16T12:00:00.000Z",
  edited: false,
  deleted: false,
  sent: true,
  reactions: [],
  ...over,
});

describe("messagesExport", () => {
  it("names who said what, with mentions and reactions by name, and leaves out deleted messages", () => {
    const json = messagesExport(
      [
        {
          kind: "chat",
          title: "Meal train",
          people: [BEN, CAT],
          messages: [
            message({ text: "Who has Tuesday?", sender: ANN, mentions: [BEN], reactions: [{ emoji: "🙏", by: [BEN, CAT] }] }),
            message({ text: "Gone now", sender: CAT, deleted: true }),
            message({ text: "I had Tuesday.", sender: CAT, edited: true }),
            message({ text: "Not out yet", sender: ANN, sent: false }),
          ],
          joinedLate: false,
          unopened: 0,
        },
      ],
      nameOf,
      "2026-12-17T00:00:00.000Z",
    );
    const file = JSON.parse(json);
    expect(file.note).toBe(MESSAGES_EXPORT_NOTE);
    expect(file.exported_at).toBe("2026-12-17T00:00:00.000Z");
    expect(file.conversations).toEqual([
      {
        kind: "chat",
        title: "Meal train",
        people: ["Ben Ortiz", "Deleted member"],
        missing: null,
        messages: [
          {
            from: "You",
            sent_at: "2026-12-16T12:00:00.000Z",
            text: "Who has Tuesday?",
            edited: false,
            mentions: ["Ben Ortiz"],
            reactions: [{ emoji: "🙏", by: ["Ben Ortiz", "Deleted member"] }],
          },
          { from: "Deleted member", sent_at: "2026-12-16T12:00:00.000Z", text: "I had Tuesday.", edited: true, mentions: [], reactions: [] },
          { from: "You", sent_at: "2026-12-16T12:00:00.000Z", text: "Not out yet", edited: false, not_sent: true, mentions: [], reactions: [] },
        ],
      },
    ]);
    expect(json).not.toContain("Gone now");
    expect(json).not.toContain(CAT);
  });

  it("says what this phone couldn't open", () => {
    const file = JSON.parse(
      messagesExport(
        [{ kind: "direct", title: "Ben Ortiz", people: [BEN], messages: [], joinedLate: true, unopened: 2 }],
        nameOf,
        "2026-12-17T00:00:00.000Z",
      ),
    );
    expect(file.conversations[0].missing).toBe(
      "Messages sent before this phone joined the conversation can't be opened here. 2 messages couldn't be opened on this phone. They aren't in this file.",
    );
  });
});

describe("exportMessages", () => {
  async function chat() {
    const c = fakeChurch({
      [ANN]: { first: "Ann", last: "Lee" },
      [BEN]: { first: "Ben", last: "Ortiz" },
      [CAT]: { first: "Cat", last: "Moss" },
    });
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const cat = phone(c, CAT, 3);
    const a = ann.start();
    const b = ben.start();
    const k = cat.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    await k.setUpMessages(cat.viewer);
    const started = await a.startChat(ann.viewer, [BEN, CAT], "Meal train");
    if (!started.ok) throw new Error("not started");
    const id = started.conversationId;
    const annSide = await a.openConversation(ann.viewer, id);
    annSide.send("Who has Tuesday?", [CAT]);
    await settled();
    const catSide = await k.openConversation(cat.viewer, id);
    await settled();
    catSide.send("I had Tuesday.", []);
    catSide.send("Wrong chat", []);
    await settled();
    const wrong = catSide.get().messages.find((m) => m.text === "Wrong chat")!;
    await catSide.remove(wrong.id);
    await settled();
    return { c, ben, b, id, annSide };
  }

  it("writes the conversations this phone opened, with a deleted account as Deleted member, and sends the server nothing", async () => {
    const { c, ben, b, id } = await chat();
    c.deleteAccount(CAT);
    c.conversations.get(id)!.members.delete(CAT);
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    const fromCat = benSide.get().messages.find((m) => m.text === "I had Tuesday.")!;
    await benSide.react(fromCat.id, "🙏");
    await settled();

    const rows = c.conversations.get(id)!.rows.length;
    const writes = ["send", "commit", "leave", "registerDevice", "removeDevice", "uploadKeyPackages", "startChat", "startDirect"] as const;
    const spies = writes.map((name) => jest.spyOn(ben.server, name));

    const result = await b.exportMessages(ben.viewer);
    if (!result.ok) throw new Error(result.message);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(c.conversations.get(id)!.rows).toHaveLength(rows);

    const file = JSON.parse(result.json);
    expect(file.conversations).toHaveLength(1);
    expect(file.conversations[0]).toMatchObject({ kind: "chat", title: "Meal train", people: ["Ann Lee"], missing: null });
    expect(file.conversations[0].messages.map((m: { from: string; text: string }) => [m.from, m.text])).toEqual([
      ["Ann Lee", "Who has Tuesday?"],
      ["Deleted member", "I had Tuesday."],
    ]);
    expect(file.conversations[0].messages[0].mentions).toEqual(["Deleted member"]);
    expect(file.conversations[0].messages[1].reactions).toEqual([{ emoji: "🙏", by: ["You"] }]);
    expect(result.json).not.toContain("Wrong chat");
  });

  it("leaves out a message a church admin removed", async () => {
    const { c, ben, b, id, annSide } = await chat();
    c.churchRemoves(id, annSide.get().messages[0].id);
    await b.openConversation(ben.viewer, id);
    await settled();

    const result = await b.exportMessages(ben.viewer);
    if (!result.ok) throw new Error(result.message);
    const file = JSON.parse(result.json);
    expect(file.conversations[0].messages.map((m: { text: string }) => m.text)).toEqual(["I had Tuesday."]);
    expect(result.json).not.toContain("Who has Tuesday?");
  });

  it("writes an account deleted after this phone kept its name as Deleted member", async () => {
    const { c, ben, b, id } = await chat();
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().people.map((p) => p.name)).toContain("Cat Moss");
    c.deleteAccount(CAT);
    const result = await b.exportMessages(ben.viewer);
    if (!result.ok) throw new Error(result.message);
    expect(result.json).not.toContain("Cat Moss");
    expect(JSON.parse(result.json).conversations[0].messages[1].from).toBe("Deleted member");
  });

  it("refuses rather than write people kept from before the conversation moved on when they can't be read again", async () => {
    const { ben, b, id, annSide } = await chat();
    await b.openConversation(ben.viewer, id);
    await settled();
    annSide.send("One more", []);
    await settled();
    jest.spyOn(ben.server, "people").mockResolvedValue(null);
    await expect(b.exportMessages(ben.viewer)).resolves.toEqual({
      ok: false,
      message: "Couldn’t export your messages. Check your connection and try again.",
    });
  });

  it("refuses rather than write a conversation without its people when they can't be read", async () => {
    const { ben } = await chat();
    const after = ben.restart();
    jest.spyOn(ben.server, "people").mockResolvedValue(null);
    await expect(after.exportMessages(ben.viewer)).resolves.toEqual({
      ok: false,
      message: "Couldn’t export your messages. Check your connection and try again.",
    });
  });

  it("leaves out a conversation the viewer started and never wrote in, without reading its people", async () => {
    const c = fakeChurch({ [ANN]: { first: "Ann", last: "Lee" }, [BEN]: { first: "Ben", last: "Ortiz" } });
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await a.startDirect(ann.viewer, BEN);
    const after = ann.restart();
    jest.spyOn(ann.server, "people").mockResolvedValue(null);
    const result = await after.exportMessages(ann.viewer);
    if (!result.ok) throw new Error(result.message);
    expect(JSON.parse(result.json).conversations).toEqual([]);
  });

  it("refuses rather than write a partial file when the list can't be read", async () => {
    const { ben, b } = await chat();
    ben.online.value = false;
    await expect(b.exportMessages(ben.viewer)).resolves.toEqual({
      ok: false,
      message: "Couldn’t export your messages. Check your connection and try again.",
    });
  });
});
