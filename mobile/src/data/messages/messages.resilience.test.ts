import type { Viewer } from "@/data/types";

import { KEY_PACKAGE_BATCH, storeKeyName } from "./device";
import { createMessages } from "./index";
import type { MessagesServer, Stored } from "./server";
import { fakeChurch, lockDeps, phone, settled } from "./testWorld";

const ANN = "a0000000-0000-4000-8000-000000000001";
const BEN = "b0000000-0000-4000-8000-000000000002";
const CAT = "c0000000-0000-4000-8000-000000000003";

const church = (more: Record<string, { first: string; last: string }> = {}) =>
  fakeChurch({
    [ANN]: { first: "Ann", last: "Lee" },
    [BEN]: { first: "Ben", last: "Ortiz" },
    [CAT]: { first: "Cat", last: "Moss" },
    ...more,
  });

type Church = ReturnType<typeof church>;
type Phone = ReturnType<typeof phone>;

const rowsOf = (c: Church, id: string) => c.conversations.get(id)!.rows;
const deviceOf = (c: Church, person: string) => [...c.devices].filter(([, d]) => d.profileId === person).map(([id]) => id)[0];
const count = (c: Church, call: string) => c.calls.filter((x) => x === call).length;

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
  a.watchMessages(ann.viewer, () => undefined);
  b.watchMessages(ben.viewer, () => undefined);
  await settled();
  return { c, ann, ben, a, b, id, annSide, benSide };
}

/** Three phones in one chat, with Ann's first message in it. */
async function chatting() {
  const c = church();
  const phones = [phone(c, ANN, 1), phone(c, BEN, 2), phone(c, CAT, 3)];
  const [ann, ben, cat] = phones;
  const [a, b, k] = phones.map((p) => p.start());
  for (const [p, m] of [
    [ann, a],
    [ben, b],
    [cat, k],
  ] as const) {
    await m.setUpMessages(p.viewer);
  }
  const started = await a.startChat(ann.viewer, [BEN, CAT], "");
  if (!started.ok) throw new Error("not started");
  const id = started.conversationId;
  const annSide = await a.openConversation(ann.viewer, id);
  annSide.send("Hello both", []);
  await settled();
  const benSide = await b.openConversation(ben.viewer, id);
  const catSide = await k.openConversation(cat.viewer, id);
  a.watchMessages(ann.viewer, () => undefined);
  b.watchMessages(ben.viewer, () => undefined);
  k.watchMessages(cat.viewer, () => undefined);
  await settled();
  return { c, ann, ben, cat, a, b, k, id, annSide, benSide, catSide };
}

const fileOf = (p: Phone, person: string, id: string) => JSON.parse(p.folder.files.get(`${person}/${id}.json`)!);

describe("who a message is from", () => {
  it("hides a message whose credential names someone other than the person its device is registered to", async () => {
    const { c, cat, catSide, annSide, benSide, id } = await chatting();
    cat.forge.as = `${BEN}:${deviceOf(c, CAT)}`;
    catSide.send("This is Ben", []);
    await settled();
    await annSide.markRead();
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello both"]);
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello both"]);
    expect(rowsOf(c, id).filter((r) => r.type === "application")).toHaveLength(2);
  });

  it("hides a message that names someone else's device as its own", async () => {
    const { c, cat, catSide, annSide } = await chatting();
    cat.forge.as = `${BEN}:${deviceOf(c, BEN)}`;
    catSide.send("Also Ben", []);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello both"]);
  });

  it("reads who owns the devices once, and not again for each message from a known one", async () => {
    const { c, annSide, benSide } = await talking();
    const before = count(c, "conversation_devices");
    annSide.send("Second", []);
    await settled();
    annSide.send("Third", []);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Second", "Third"]);
    expect(count(c, "conversation_devices")).toBe(before);
  });

  it("still shows what someone sent before their phone was removed from the server", async () => {
    const { c, ann, k, benSide, catSide, annSide, id } = await chatting();
    benSide.send("Hi from Ben", []);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello both", "Hi from Ben"]);
    ann.online.value = false;
    catSide.send("Signing off", []);
    await settled();
    await k.leaveMessages(CAT, "delete");
    expect(rowsOf(c, id).find((r) => r.type === "application" && r.senderDeviceId === null)).toBeDefined();
    ann.online.value = true;
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello both", "Hi from Ben", "Signing off"]);
  });

  it("hides a message from a removed phone whose credential names a phone the server still lists", async () => {
    const { c, ann, b, benSide, annSide, id, ben } = await chatting();
    ann.online.value = false;
    ben.forge.as = `${CAT}:${deviceOf(c, CAT)}`;
    benSide.send("This is Cat", []);
    await settled();
    await b.leaveMessages(BEN, "delete");
    expect(rowsOf(c, id).find((r) => r.type === "application" && r.senderDeviceId === null)).toBeDefined();
    ann.online.value = true;
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello both"]);
  });

  /** Ann's next catch-up reads who owns the devices, and Cat's phone is removed just before that read. */
  function removeCatDuringRead(c: Church, ann: Phone, k: ReturnType<Phone["start"]>, id: string, forget: boolean) {
    const path = `${ANN}/${id}.json`;
    const saved = JSON.parse(ann.folder.files.get(path)!);
    saved.devicesStale = true;
    if (forget) saved.devices = {};
    ann.folder.files.set(path, JSON.stringify(saved));
    const read = ann.server.conversationDevices;
    let removed = false;
    ann.server.conversationDevices = async (...args) => {
      if (!removed) {
        removed = true;
        await k.leaveMessages(CAT, "delete");
        expect(c.devices.has(deviceOf(c, CAT) ?? "")).toBe(false);
      }
      return read(...args);
    };
  }

  it("shows a message whose phone was removed after it was fetched and before the devices were read", async () => {
    const { c, ann, k, benSide, catSide, id } = await chatting();
    benSide.send("Hi from Ben", []);
    await settled();
    ann.online.value = false;
    catSide.send("Signing off", []);
    await settled();
    removeCatDuringRead(c, ann, k, id, false);
    ann.online.value = true;
    const again = ann.restart();
    await again.setUpMessages(ann.viewer);
    const side = await again.openConversation(ann.viewer, id);
    await settled();
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello both", "Hi from Ben", "Signing off"]);
    expect(fileOf(ann, ANN, id).unopened).toBe(0);
  });

  it("still shows the message when fetching it again fails, after a save in between, once a catch-up gets through", async () => {
    const { c, ann, k, benSide, catSide, id } = await chatting();
    benSide.send("Hi from Ben", []);
    await settled();
    ann.online.value = false;
    catSide.send("Signing off", []);
    await settled();
    removeCatDuringRead(c, ann, k, id, false);
    const fetch = ann.server.fetch;
    let fetches = 0;
    // The first catch-up's fetch again, the one after the device read, gets no answer.
    ann.server.fetch = async (...args) => ((fetches += 1) === 2 ? null : fetch(...args));
    ann.online.value = true;
    const again = ann.restart();
    await again.setUpMessages(ann.viewer);
    const side = await again.openConversation(ann.viewer, id);
    await settled();
    expect(fetches).toBe(2);
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello both", "Hi from Ben"]);
    const readBefore = fileOf(ann, ANN, id).readSeq;
    await side.markRead();
    await settled();
    expect(fileOf(ann, ANN, id).readSeq).toBeGreaterThan(readBefore);

    ann.server.fetch = fetch;
    await again.conversations(ann.viewer);
    await settled();
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello both", "Hi from Ben", "Signing off"]);
    expect(fileOf(ann, ANN, id).unopened).toBe(0);
    // Taken now, so a save lets the module forget it.
    expect([...ann.stores.values()].every((d) => (d as unknown as { opened: Map<string, unknown> }).opened.size === 0)).toBe(true);
  });

  it("hides, once and without holding up what follows, a message from a removed phone it never knew", async () => {
    const { c, ann, k, benSide, catSide, id } = await chatting();
    ann.online.value = false;
    catSide.send("Signing off", []);
    await settled();
    benSide.send("Still here", []);
    await settled();
    removeCatDuringRead(c, ann, k, id, true);
    ann.online.value = true;
    const again = ann.restart();
    await again.setUpMessages(ann.viewer);
    const side = await again.openConversation(ann.viewer, id);
    await settled();
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello both", "Still here"]);
    expect(fileOf(ann, ANN, id).unopened).toBe(1);
    expect(fileOf(ann, ANN, id).cursor).toBeGreaterThanOrEqual(rowsOf(c, id).filter((r) => r.type === "application").at(-1)!.seq);
  });

  it("adds only a key package whose credential names the device and person it was claimed for", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    await ben.start().setUpMessages(ben.viewer);
    // Ben's device's packages name Cat instead.
    const benDevice = deviceOf(c, BEN);
    const packages = c.devices.get(benDevice)!.packages;
    packages.splice(0, packages.length, new TextEncoder().encode(JSON.stringify({ kp: `${CAT}:${benDevice}`, n: 0 })));
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const side = await a.openConversation(ann.viewer, started.conversationId);
    side.send("Only for Ben", []);
    await settled();
    expect(rowsOf(c, started.conversationId)).toHaveLength(0);
    expect(side.get().messages.map((m) => m.status)).toEqual(["waiting"]);
  });
});

describe("a phone that stops", () => {
  it("shows a message it opened but hadn't saved, after the app starts again", async () => {
    const { ann, ben, b, annSide, id } = await talking();
    const write = ben.folder.write;
    let refused = 0;
    ben.folder.write = async (file, text) => {
      if (file.endsWith(`${id}.json`)) {
        refused += 1;
        throw new Error("stopped");
      }
      return write(file, text);
    };
    annSide.send("Before the stop", []);
    await settled();
    await b.conversations(ben.viewer).catch(() => undefined);
    await settled();
    expect(refused).toBeGreaterThan(0);
    ben.folder.write = write;

    const again = ben.restart();
    await again.setUpMessages(ben.viewer);
    const side = await again.openConversation(ben.viewer, id);
    await settled();
    expect(side.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Before the stop"]);
    // Saved now, so the module keeps nothing of it.
    expect([...ben.stores.values()].every((d) => (d as unknown as { opened: Map<string, unknown> }).opened.size === 0)).toBe(true);
    expect(ann.stores.size).toBe(1);
  });

  it("clears text the module kept when the app stopped after saving the conversation, when it is next caught up", async () => {
    const { ben, annSide, id } = await talking();
    const kept = () => [...ben.stores.values()].reduce((n, d) => n + (d as unknown as { opened: Map<string, unknown> }).opened.size, 0);
    const forget = ben.mls.forgetOpened;
    ben.mls.forgetOpened = async () => undefined;
    annSide.send("Saved, never forgotten", []);
    await settled();
    expect(kept()).toBeGreaterThan(0);
    ben.mls.forgetOpened = forget;

    const again = ben.restart();
    await again.setUpMessages(ben.viewer);
    await again.openConversation(ben.viewer, id);
    await settled();
    expect(kept()).toBe(0);
  });

  it("takes a commit again when the module couldn't save it, instead of moving past it", async () => {
    const { c, ann, ben, b, annSide, id } = await talking();
    // Ann's second phone: her first one lets it in with a commit.
    const second = phone(c, ANN, 3);
    await second.start().setUpMessages(second.viewer);
    // Coming back to the app is when a phone commits what the server queued.
    ann.setActive(false);
    ben.setActive(false);
    ann.setActive(true);
    await settled();
    const commit = rowsOf(c, id).filter((r) => r.type === "commit").at(-1)!;
    expect(commit.epoch).toBe(1);

    ben.failNext.code = "storage";
    await b.conversations(ben.viewer).catch(() => undefined);
    await settled();
    expect(fileOf(ben, BEN, id).cursor).toBeLessThan(commit.seq);

    await b.conversations(ben.viewer);
    await settled();
    expect(fileOf(ben, BEN, id).cursor).toBeGreaterThanOrEqual(commit.seq);
    annSide.send("After the commit", []);
    await settled();
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "After the commit"]);
  });
});

describe("a commit applied before a stop", () => {
  it("still moves the file to the commit's epoch when the app starts again", async () => {
    const { c, ann, ben, id } = await talking();
    const write = ben.folder.write;
    // Ben's phone stops after the module applies the commit, before the file is saved.
    ben.folder.write = async (file, text) => {
      if (file.endsWith(`${id}.json`)) throw new Error("stopped");
      return write(file, text);
    };
    const second = phone(c, ANN, 3);
    await second.start().setUpMessages(second.viewer);
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    const commit = rowsOf(c, id).filter((r) => r.type === "commit").at(-1)!;
    expect(commit.epoch).toBe(1);
    expect(fileOf(ben, BEN, id).group.epoch).toBeLessThan(commit.epoch + 1);
    ben.folder.write = write;

    const again = ben.restart();
    await again.setUpMessages(ben.viewer);
    await again.conversations(ben.viewer);
    await settled();
    expect(fileOf(ben, BEN, id).cursor).toBeGreaterThanOrEqual(commit.seq);
    expect(fileOf(ben, BEN, id).group.epoch).toBe(commit.epoch + 1);
    expect(fileOf(ben, BEN, id).unopened).toBe(0);
  });
});

describe("a commit whose answer is lost", () => {
  /** Ann's phone, with a direct message to Ben whose first commit is in her hands. */
  async function firstCommitPending(lose: (stored: () => Promise<Stored>) => Promise<Stored>) {
    const c = church();
    const ann = phone(c, ANN, 1);
    const ben = phone(c, BEN, 2);
    const a = ann.start();
    const b = ben.start();
    await a.setUpMessages(ann.viewer);
    await b.setUpMessages(ben.viewer);
    const commit = ann.server.commit;
    let first = true;
    ann.server.commit = (...args) => {
      if (!first) return commit(...args);
      first = false;
      return lose(() => commit(...args));
    };
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    return { c, ann, ben, a, b, id: started.conversationId };
  }

  it("sends the same commit again when the server never got it, and the conversation goes on", async () => {
    const { c, a, b, ann, ben, id } = await firstCommitPending(async () => ({ ok: false, why: "failed" }));
    const side = await a.openConversation(ann.viewer, id);
    side.send("After a lost commit", []);
    await settled();
    await a.conversations(ann.viewer);
    await settled();
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["After a lost commit"]);
  });

  it("keeps it staged when the first copy is stored after the catch-up that missed it", async () => {
    let late: (() => Promise<Stored>) | null = null;
    const { c, a, b, ann, ben, id } = await firstCommitPending(async (stored) => {
      late = stored;
      return { ok: false, why: "failed" };
    });
    // The first copy lands just as the phone sends it again.
    const commit = ann.server.commit;
    ann.server.commit = async (...args) => {
      if (late) {
        const land = late;
        late = null;
        await land();
      }
      return commit(...args);
    };
    const side = await a.openConversation(ann.viewer, id);
    side.send("After a late commit", []);
    await settled();
    await a.conversations(ann.viewer);
    await settled();
    expect(rowsOf(c, id).filter((r) => r.type === "commit")).toHaveLength(1);
    expect(side.get().messages.map((m) => [m.text, m.status])).toEqual([["After a late commit", "sent"]]);
    const benSide = await b.openConversation(ben.viewer, id);
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["After a late commit"]);
  });
});

describe("changing a message whose send had no answer", () => {
  it("edits it once a catch-up finds the server stored it", async () => {
    const { ann, annSide, benSide } = await talking();
    // Out of the app, so no live catch-up finds the row first.
    ann.setActive(false);
    ann.loseNextAnswer.value = true;
    annSide.send("Typo", []);
    await settled();
    const message = annSide.get().messages[1];
    expect(message.status).toBe("failed");
    await expect(annSide.edit(message.id, "Fixed", [])).resolves.toEqual({ ok: true });
    await settled();
    expect(benSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Fixed"]);
  });

  it("asks to try again while it can't be told whether the server has it", async () => {
    const { c, ann, annSide, benSide, id } = await talking();
    ann.online.value = false;
    annSide.send("Maybe sent", []);
    await settled();
    const message = annSide.get().messages[1];
    await expect(annSide.remove(message.id)).resolves.toMatchObject({ ok: false });
    ann.online.value = true;
    await expect(annSide.remove(message.id)).resolves.toMatchObject({ ok: false });
    expect(annSide.get().messages.map((m) => m.text)).toEqual(["Hello Ben", "Maybe sent"]);

    annSide.retry(message.id);
    await settled();
    await expect(annSide.remove(message.id)).resolves.toEqual({ ok: true });
    await settled();
    expect(benSide.get().messages.filter((m) => m.deleted).map((m) => m.id)).toEqual([message.id]);
    expect(rowsOf(c, id).filter((r) => r.id === message.id)).toHaveLength(1);
  });

  it("applies a deletion here once a catch-up finds the server stored it after a lost answer", async () => {
    const { ann, annSide, benSide } = await talking();
    const [first] = annSide.get().messages;
    ann.setActive(false);
    ann.loseNextAnswer.value = true;
    await expect(annSide.remove(first.id)).resolves.toMatchObject({ ok: false });
    await settled();
    expect(benSide.get().messages[0].deleted).toBe(true);
    expect(annSide.get().messages[0].deleted).toBeFalsy();
    ann.setActive(true);
    await settled();
    expect(annSide.get().messages[0].deleted).toBe(true);
  });

  it("changes a message here alone when it was never handed to the server", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const started = await a.startDirect(ann.viewer, BEN);
    if (!started.ok) throw new Error("not started");
    const side = await a.openConversation(ann.viewer, started.conversationId);
    side.send("Waiting", []);
    await settled();
    const [message] = side.get().messages;
    expect(message.status).toBe("waiting");
    await expect(side.edit(message.id, "Still waiting", [])).resolves.toEqual({ ok: true });
    expect(side.get().messages.map((m) => m.text)).toEqual(["Still waiting"]);
  });
});

describe("edits from two phones", () => {
  it("ends on this phone's own edit when an earlier edit from the person's other phone is fetched after it", async () => {
    const { c, ann, annSide, benSide, id } = await talking();
    const second = phone(c, ANN, 3);
    const a2 = second.start();
    await a2.setUpMessages(second.viewer);
    // Coming back to the app is when a phone commits what the server queued.
    ann.setActive(false);
    ann.setActive(true);
    await settled();
    annSide.send("Draft", []);
    await settled();
    const side2 = await a2.openConversation(second.viewer, id);
    await settled();
    const draft = side2.get().messages.find((m) => m.text === "Draft")!;

    // Out of the app, so no live catch-up fetches the other phone's edit before this phone sends its own.
    ann.setActive(false);
    await expect(side2.edit(draft.id, "From the second phone", [])).resolves.toEqual({ ok: true });
    await settled();
    await expect(annSide.edit(draft.id, "From the first phone", [])).resolves.toEqual({ ok: true });
    ann.setActive(true);
    await settled();
    const textOf = (side: typeof annSide) => side.get().messages.find((m) => m.id === draft.id)!.text;
    expect(textOf(annSide)).toBe("From the first phone");
    expect(textOf(benSide)).toBe("From the first phone");
  });
});

describe("membership changes queued before a commit", () => {
  it("removes in the same pass a phone queued to leave after it was queued to join", async () => {
    const { c, ann, ben, id } = await talking();
    const cat = phone(c, CAT, 3);
    await cat.start().setUpMessages(cat.viewer);
    // Only the pass below commits what is queued: no phone is listening for the server's rows.
    ben.setActive(false);
    const again = ann.restart();
    await again.setUpMessages(ann.viewer);
    const conversation = c.conversations.get(id)!;
    conversation.members.add(CAT);
    const catDevice = deviceOf(c, CAT);
    conversation.pending.push(
      { id: "f0000000-0000-4000-8000-000000000001", change: "add", profileId: CAT, deviceId: null },
      { id: "f0000000-0000-4000-8000-000000000002", change: "remove", profileId: CAT, deviceId: catDevice },
    );
    await again.openConversation(ann.viewer, id);
    await settled();
    expect(conversation.pending).toEqual([]);
    const commits = rowsOf(c, id).filter((r) => r.type === "commit");
    const members = (row: (typeof commits)[number]) => JSON.parse(new TextDecoder().decode(row.bytes)).members as string[];
    expect(members(commits.at(-2)!)).toContain(`${CAT}:${catDevice}`);
    expect(members(commits.at(-1)!)).not.toContain(`${CAT}:${catDevice}`);
  });
});

describe("first open", () => {
  it.each([
    ["uploads nothing when the lost upload is all there", 0, KEY_PACKAGE_BATCH],
    ["uploads only the shortfall when some were claimed since", 30, KEY_PACKAGE_BATCH],
  ])("%s", async (_what, claimedSince, after) => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const upload = ann.server.uploadKeyPackages;
    let lose = true;
    ann.server.uploadKeyPackages = async (...args) => {
      const stored = await upload(...args);
      if (!lose) return stored;
      lose = false;
      return false;
    };
    await expect(ann.start().setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
    const [device] = [...c.devices.values()];
    expect(device.packages).toHaveLength(KEY_PACKAGE_BATCH);
    device.packages.splice(0, claimedSince);
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(device.packages).toHaveLength(after);
    expect(c.devices.size).toBe(1);
  });

  it("removes a device the server registered at sign-out, even when its first key packages never went in", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    ann.server.keyPackagesRemaining = async () => null;
    const a = ann.start();
    await expect(a.setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
    expect(c.devices.size).toBe(1);
    await a.leaveMessages(ANN, "delete");
    expect(c.devices.size).toBe(0);
  });

  it("removes a device at sign-out whose registration reached the server but whose answer was lost", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const register = ann.server.registerDevice;
    ann.server.registerDevice = async (...args) => {
      await register(...args);
      return false;
    };
    const a = ann.start();
    await expect(a.setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
    expect(c.devices.size).toBe(1);
    await a.leaveMessages(ANN, "delete");
    expect(c.devices.size).toBe(0);
  });

  it("keeps a registered device's id until the server confirms it is retired", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    await expect(ann.start().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    const [first] = [...c.devices.keys()];
    // The store's key is gone, so the device can never open again.
    ann.keychain.clear();
    const remove = ann.server.removeDevice;
    ann.server.removeDevice = async () => false;
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toMatchObject({ ok: false });
    expect([...c.devices.keys()]).toEqual([first]);
    ann.server.removeDevice = remove;
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect(c.devices.has(first)).toBe(false);
    expect(c.devices.size).toBe(1);
  });

  it("uploads nothing more when the server already holds more than a batch", async () => {
    const c = church();
    const ann = phone(c, ANN, 1);
    const upload = ann.server.uploadKeyPackages;
    ann.server.uploadKeyPackages = async (deviceId, packages) => {
      await upload(deviceId, [...packages, ...packages.slice(0, 20)]);
      return false;
    };
    await ann.start().setUpMessages(ann.viewer);
    ann.server.uploadKeyPackages = upload;
    await expect(ann.restart().setUpMessages(ann.viewer)).resolves.toEqual({ ok: true });
    expect([...c.devices.values()][0].packages).toHaveLength(KEY_PACKAGE_BATCH + 20);
  });

  it("hands a pending setup only to its own person: a sign-out waits for it, and the next person gets their own", async () => {
    const c = church();
    const shared = phone(c, ANN, 1);
    const annServer = c.serverFor(ANN).server;
    const benServer = c.serverFor(BEN).server;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const register = annServer.registerDevice;
    annServer.registerDevice = async (...args) => {
      await held;
      return register(...args);
    };
    // The client the calls go through signs in as whoever is signed in now.
    let current = annServer;
    const server = new Proxy({} as MessagesServer, { get: (_target, key: keyof MessagesServer) => current[key] });
    let ids = 0;
    const messages = createMessages({
      server,
      mls: shared.mls,
      folder: shared.folder,
      passkeys: null,
      ...lockDeps(shared.folder, shared.stores, () => ({ userId: current === annServer ? ANN : BEN, sessionId: null })),
      foreground: { active: () => true, listen: () => () => undefined },
      newId: () => `00000009-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
    });
    const benViewer = { ...shared.viewer, userId: BEN, firstName: "Ben", lastName: "Ortiz" } as Viewer;

    const annSetUp = messages.setUpMessages(shared.viewer);
    const signedOut = messages.leaveMessages(ANN, "delete");
    current = benServer;
    const benSetUp = messages.setUpMessages(benViewer);
    release();
    await signedOut;
    await annSetUp;
    await expect(benSetUp).resolves.toEqual({ ok: true });

    expect([...c.devices.values()].filter((d) => d.profileId === BEN)).toHaveLength(1);
    expect(shared.keychain.has(storeKeyName(ANN))).toBe(false);
    expect([...shared.folder.files.keys()].filter((path) => !path.startsWith("locks/")).every((path) => path.startsWith(`${BEN}/`))).toBe(true);
    // Only the id of the phone the server still lists for Ann stays, to be removed when she signs in again.
    expect(JSON.parse(shared.folder.files.get(`locks/${ANN}.json`)!)).toMatchObject({ held: false, deviceId: null, stale: [expect.any(String)] });
    const started = await messages.startChat(benViewer, [CAT], "Ben's chat");
    if (!started.ok) throw new Error("not started");
    expect(shared.folder.files.has(`${BEN}/${started.conversationId}.json`)).toBe(true);
  });
});

describe("the list and coming back to the app", () => {
  it("reads a conversation's people once while the list shows it hasn't moved on", async () => {
    const { c, a, ann, id } = await talking();
    await a.conversations(ann.viewer);
    const once = count(c, `people:${id}`);
    await a.conversations(ann.viewer);
    await a.conversations(ann.viewer);
    expect(count(c, `people:${id}`)).toBe(once);
  });

  it("catches up only the conversations with something new, a few at a time", async () => {
    const more: Record<string, { first: string; last: string }> = {};
    const others = [1, 2, 3, 4, 5, 6].map((n) => `e0000000-0000-4000-8000-00000000000${n}`);
    for (const [n, id] of others.entries()) more[id] = { first: `P${n}`, last: "Test" };
    const c = church(more);
    const ann = phone(c, ANN, 1);
    const a = ann.start();
    await a.setUpMessages(ann.viewer);
    const sides = [];
    for (const [n, person] of others.entries()) {
      const p = phone(c, person, 10 + n);
      const m = p.start();
      await m.setUpMessages(p.viewer);
      const started = await a.startDirect(ann.viewer, person);
      if (!started.ok) throw new Error("not started");
      (await a.openConversation(ann.viewer, started.conversationId)).send("Hi", []);
      await settled();
      sides.push({ id: started.conversationId, side: await m.openConversation(p.viewer, started.conversationId) });
    }
    await settled();
    const stop = a.watchMessages(ann.viewer, () => undefined);
    await settled();

    ann.setActive(false);
    for (const { side } of sides.slice(0, 5)) side.send("While you were away", []);
    await settled();
    const fetch = ann.server.fetch;
    let running = 0;
    let most = 0;
    ann.server.fetch = async (...args) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      try {
        return await fetch(...args);
      } finally {
        running -= 1;
      }
    };
    c.calls.length = 0;
    ann.setActive(true);
    await settled();
    await settled();
    const fetched = new Set(c.calls.filter((x) => x.startsWith("fetch:")).map((x) => x.slice(6)));
    expect(fetched).toEqual(new Set(sides.slice(0, 5).map((s) => s.id)));
    expect(most).toBe(4);
    expect(count(c, "pending_in")).toBe(1);
    stop();
  });
});
