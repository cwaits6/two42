// Runs Messages against the real tables and functions of a local Supabase
// stack, as two seeded members on two "phones". The MLS module is the test
// stand-in (no native code runs in Node), so this proves what the server sees
// and how the engine and the server's rules fit, not the encryption itself.
// Runs only through its own config, never in the default suite, and only on a
// throwaway stack (`npm run phone:dev -- up`), because it turns Messages on
// for the seeded church and leaves rows behind:
//   LOCAL_SUPABASE_URL=http://127.0.0.1:56721 LOCAL_SUPABASE_KEY=<publishable key> \
//   LOCAL_SUPABASE_SERVICE_KEY=<service key> npx jest -c jest.local.config.js src/data/messages
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import type { Viewer } from "@/data/types";

import { memoryFolder } from "./files";
import { createMessages } from "./index";
import { createMessagesServer } from "./server";
import type { Passkeys } from "./passkey";
import { fakePasskeys } from "./testPasskeys";
import { fakeMls, lockDeps } from "./testWorld";

const url = process.env.LOCAL_SUPABASE_URL;
const key = process.env.LOCAL_SUPABASE_KEY;
const serviceKey = process.env.LOCAL_SUPABASE_SERVICE_KEY;
if (!url || !key || !serviceKey) {
  throw new Error("Set LOCAL_SUPABASE_URL, LOCAL_SUPABASE_KEY and LOCAL_SUPABASE_SERVICE_KEY to a throwaway local stack.");
}
if (!/^http:\/\/(127\.0\.0\.1|localhost):56721$/.test(url)) {
  throw new Error("This test writes rows: run it only against the throwaway stack on :56721.");
}

jest.setTimeout(60_000);

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean, what: string): Promise<number> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 10_000) throw new Error(`Timed out waiting for ${what}`);
    await wait(20);
  }
  return Date.now() - started;
}

async function member(email: string) {
  const memory = new Map<string, string>();
  const client: SupabaseClient = createClient(url!, key!, {
    auth: {
      storage: {
        getItem: async (k: string) => memory.get(k) ?? null,
        setItem: async (k: string, v: string) => void memory.set(k, v),
        removeItem: async (k: string) => void memory.delete(k),
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: "password123" });
  if (error || !data.user) throw new Error(`Could not sign in the seeded member: ${error?.code}`);
  const profile = await client.from("profiles").select("id, org_id, first_name").eq("id", data.user.id).single();
  const row = profile.data as { id: string; org_id: string; first_name: string };
  const signedIn = () => ({ userId: row.id, sessionId: null });
  const folder = memoryFolder();
  const { mls, stores } = fakeMls((path) => folder.files.set(path.slice(folder.root().length + 1), "(encrypted store)"));
  const messages = createMessages({
    server: createMessagesServer(client),
    mls,
    folder,
    passkeys: null,
    ...lockDeps(folder, stores, signedIn),
    foreground: { active: () => true, listen: () => () => undefined },
    newId: randomUUID,
  });
  const viewer = { userId: row.id, orgId: row.org_id, role: "member", firstName: row.first_name } as Viewer;
  /** Another phone the member signs in on: the same session, with nothing kept from the first. */
  const newPhone = (passkeys: Passkeys | null = null) => {
    const other = memoryFolder();
    const module = fakeMls((path) => other.files.set(path.slice(other.root().length + 1), "(encrypted store)"));
    return createMessages({
      server: createMessagesServer(client),
      mls: module.mls,
      folder: other,
      passkeys,
      ...lockDeps(other, module.stores, signedIn),
      foreground: { active: () => true, listen: () => () => undefined },
      newId: randomUUID,
    });
  };
  return { client, messages, viewer, folder, mls, newPhone };
}

describe("Messages against a local stack", () => {
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  let mia: Awaited<ReturnType<typeof member>>;
  let ava: Awaited<ReturnType<typeof member>>;
  const stops: (() => void)[] = [];

  beforeAll(async () => {
    mia = await member("mia.fakeworth@example.test");
    ava = await member("ava.sampleton@example.test");
    // The switch is the church admin's; the service key stands in for them here.
    const { error } = await admin.from("organizations").update({ messages_enabled: true }).eq("id", mia.viewer.orgId);
    expect(error).toBeNull();
    // A fresh pair each run: an earlier run's phones are gone with their memory.
    await admin.from("conversations").delete().eq("org_id", mia.viewer.orgId).in("kind", ["direct", "chat"]);
    await admin.from("devices").delete().eq("org_id", mia.viewer.orgId).in("profile_id", [mia.viewer.userId, ava.viewer.userId]);
    // An earlier run's backup would be there to restore, and its tries count toward the five an hour.
    for (const table of ["messages_backups", "messages_backup_tries"]) {
      const cleared = await admin.from(table).delete().eq("org_id", mia.viewer.orgId).eq("profile_id", mia.viewer.userId);
      expect(cleared.error).toBeNull();
    }
  });

  afterAll(async () => {
    for (const stop of stops) stop();
    await Promise.all([mia.client.removeAllChannels(), ava.client.removeAllChannels()]);
    await Promise.all([mia.client.auth.signOut(), ava.client.auth.signOut()]);
  });

  it("reads the church's switch", async () => {
    await expect(mia.messages.messagesEnabled(mia.viewer)).resolves.toBe(true);
  });

  it("registers each phone with its public key and a batch of key packages", async () => {
    await expect(mia.messages.setUpMessages(mia.viewer)).resolves.toEqual({ ok: true });
    const devices = await admin.from("devices").select("id, profile_id, credential_key").eq("org_id", mia.viewer.orgId).eq("profile_id", mia.viewer.userId);
    expect(devices.data).toHaveLength(1);
    const packages = await admin.from("key_packages").select("id", { count: "exact", head: true }).eq("org_id", mia.viewer.orgId).eq("device_id", devices.data![0].id);
    expect(packages.count).toBe(50);
  });

  it("holds a message for someone whose phone has not set up Messages, then sends it, live, as ciphertext", async () => {
    const people = await mia.messages.messageablePeople(mia.viewer);
    expect(people.map((p) => p.id)).toContain(ava.viewer.userId);

    const started = await mia.messages.startDirect(mia.viewer, ava.viewer.userId);
    if (!started.ok) throw new Error(started.message);
    const id = started.conversationId;
    const miaSide = await mia.messages.openConversation(mia.viewer, id);
    miaSide.send("Welcome to the group, Ava", []);
    await until(() => miaSide.get().messages[0]?.status === "waiting", "the waiting status");
    expect(miaSide.get().waitingFor).toBe("Ava");
    const none = await admin.from("mls_messages").select("id", { count: "exact", head: true }).eq("org_id", mia.viewer.orgId).eq("conversation_id", id);
    expect(none.count).toBe(0);

    await expect(ava.messages.setUpMessages(ava.viewer)).resolves.toEqual({ ok: true });
    // The seeded groups' and teams' chats are listed too.
    const listed = (await ava.messages.conversations(ava.viewer)).find((c) => c.id === id);
    expect(listed).toMatchObject({ id, notJoinedFor: "Mia", preview: null });

    stops.push(mia.messages.watchMessages(mia.viewer, () => undefined), ava.messages.watchMessages(ava.viewer, () => undefined));
    await until(() => miaSide.get().messages[0]?.status === "sent", "the held message to send");

    const avaSide = await ava.messages.openConversation(ava.viewer, id);
    await until(() => avaSide.get().messages.length === 1, "the message on the other phone");
    expect(avaSide.get().messages[0]).toMatchObject({ text: "Welcome to the group, Ava", mine: false });
    expect(avaSide.get().title).toMatch(/^Mia /);

    // Give both phones' topics time to join before timing a live delivery.
    await wait(1500);
    avaSide.send("Thanks @Mia", [mia.viewer.userId]);
    const took = await until(() => miaSide.get().messages.length === 2, "the live reply");
    expect(took).toBeLessThan(1000);
    expect(miaSide.get().messages[1]).toMatchObject({ text: "Thanks @Mia", mentions: [mia.viewer.userId], mine: false });

    await expect(miaSide.react(miaSide.get().messages[1].id, "🙏")).resolves.toEqual({ ok: true });
    await until(() => avaSide.get().messages[1]?.reactions.length === 1, "the reaction");
    await expect(miaSide.edit(miaSide.get().messages[0].id, "Welcome, Ava", [])).resolves.toEqual({ ok: true });
    await until(() => avaSide.get().messages[0]?.edited === true, "the edit");
    avaSide.markRead();
    await until(() => miaSide.get().seenId !== null, "Seen");

    const rows = await admin
      .from("mls_messages")
      .select("seq, content_type, ciphertext, epoch")
      .eq("org_id", mia.viewer.orgId)
      .eq("conversation_id", id)
      .order("seq");
    const types = (rows.data ?? []).map((r) => r.content_type);
    expect(types.slice(0, 2)).toEqual(["commit", "welcome"]);
    // Text, a mention, a reaction, an edit and Seen: all one kind of row to the server.
    expect(types.slice(2).every((t) => t === "application")).toBe(true);
    expect(types.length).toBeGreaterThanOrEqual(7);
    for (const row of rows.data ?? []) {
      const bytes = Buffer.from(String(row.ciphertext).replace(/^\\x/, ""), "hex").toString("utf8");
      expect(bytes).not.toContain("Welcome");
      expect(bytes).not.toContain("Thanks");
    }
    const seqs = (rows.data ?? []).map((r) => Number(r.seq));
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("stores a retried send once", async () => {
    const row = (await mia.messages.conversations(mia.viewer)).find((c) => c.kind === "direct")!;
    const side = await mia.messages.openConversation(mia.viewer, row.id);
    const before = await admin.from("mls_messages").select("id", { count: "exact", head: true }).eq("org_id", mia.viewer.orgId).eq("conversation_id", row.id);
    side.send("Sent once", []);
    await until(() => side.get().messages.some((m) => m.text === "Sent once" && m.status === "sent"), "the send");
    const sent = side.get().messages.find((m) => m.text === "Sent once")!;
    const stored = await admin
      .from("mls_messages")
      .select("seq, sender_device_id, epoch, ciphertext")
      .eq("org_id", mia.viewer.orgId)
      .eq("id", sent.id)
      .single();
    const first = stored.data as { seq: number; sender_device_id: string; epoch: number; ciphertext: string };
    const bytes = new Uint8Array(Buffer.from(String(first.ciphertext).replace(/^\\x/, ""), "hex"));
    const server = createMessagesServer(mia.client);
    // The same send again, as a retry after a lost answer would send it.
    const again = await server.send(row.id, first.sender_device_id, Number(first.epoch), bytes, sent.id);
    expect(again).toEqual({ ok: true, seq: Number(first.seq) });
    const otherDevice = await server.send(row.id, randomUUID(), Number(first.epoch), bytes, sent.id);
    expect(otherDevice.ok).toBe(false);
    const after = await admin.from("mls_messages").select("id", { count: "exact", head: true }).eq("org_id", mia.viewer.orgId).eq("conversation_id", row.id);
    expect(after.count).toBe((before.count ?? 0) + 1);
  });

  it("starts a chat whose name the server never holds, and leaves it", async () => {
    const started = await mia.messages.startChat(mia.viewer, [ava.viewer.userId], "Meal train");
    if (!started.ok) throw new Error(started.message);
    const side = await mia.messages.openConversation(mia.viewer, started.conversationId);
    side.send("Who has Tuesday?", []);
    await until(() => side.get().messages[0]?.status === "sent", "the chat's first message");
    const avaSide = await ava.messages.openConversation(ava.viewer, started.conversationId);
    await until(() => avaSide.get().title === "Meal train", "the chat's name on the other phone");

    await expect(ava.messages.leaveChat(ava.viewer, started.conversationId)).resolves.toEqual({ ok: true });
    expect((await ava.messages.conversations(ava.viewer)).map((c) => c.id)).not.toContain(started.conversationId);
    await mia.messages.conversations(mia.viewer);
    const pending = await admin.from("conversation_pending_changes").select("id").eq("org_id", mia.viewer.orgId).eq("conversation_id", started.conversationId);
    expect(pending.error).toBeNull();
  });

  it("turns on backup, restores it on another phone, and a new key replaces the old one", async () => {
    const started = await mia.messages.startDirect(mia.viewer, ava.viewer.userId);
    if (!started.ok) throw new Error(started.message);
    const id = started.conversationId;
    const first = await mia.messages.turnOnBackup(mia.viewer, "key");
    if (!first.ok) throw new Error(first.why);
    await expect(mia.messages.backupStatus(mia.viewer)).resolves.toMatchObject({ state: "on" });
    const stored = await admin.from("messages_backups").select("ciphertext").eq("org_id", mia.viewer.orgId).eq("profile_id", mia.viewer.userId).single();
    const bytes = Buffer.from(String((stored.data as { ciphertext: string }).ciphertext).replace(/^\\x/, ""), "hex").toString("latin1");
    expect(bytes).not.toContain("Welcome");
    expect(bytes).not.toContain(first.key);

    const second = mia.newPhone();
    await expect(second.setUpMessages(mia.viewer)).resolves.toEqual({ ok: true });
    await expect(second.backupPrompt(mia.viewer)).resolves.toBe("restoreKey");
    await expect(second.restoreBackup(mia.viewer, first.key)).resolves.toEqual({ ok: true });
    const texts = (await second.openConversation(mia.viewer, id)).get().messages.map((m) => m.text);
    expect(texts).toEqual(expect.arrayContaining(["Welcome, Ava", "Thanks @Mia"]));

    // The stand-in's random bytes are fixed; a real phone's never repeat.
    mia.mls.createStoreKey = async () => new Uint8Array(32).fill(9);
    const next = await mia.messages.makeNewKey(mia.viewer);
    if (!next.ok) throw new Error(next.why);
    const third = mia.newPhone();
    await expect(third.setUpMessages(mia.viewer)).resolves.toEqual({ ok: true });
    await expect(third.restoreBackup(mia.viewer, first.key)).resolves.toEqual({ ok: false, why: "wrong_key" });
    await expect(third.restoreBackup(mia.viewer, next.key)).resolves.toEqual({ ok: true });
  });

  it("turns on backup with a passkey, and the passkey opens it until an app that knows nothing of passkeys makes a new key", async () => {
    // Stand-ins for the password app and the sign-in server; the backup and the sealed key are the stack's.
    const passkeys = fakePasskeys().passkeys();
    const row = () => admin.from("messages_backups").select("passkey_id, passkey_sealed_key").eq("org_id", mia.viewer.orgId).eq("profile_id", mia.viewer.userId).single();
    await admin.from("messages_backup_tries").delete().eq("org_id", mia.viewer.orgId).eq("profile_id", mia.viewer.userId);
    const first = mia.newPhone(passkeys);
    await expect(first.setUpMessages(mia.viewer)).resolves.toEqual({ ok: true });
    // The last test's backup is still stored, so this phone replaces it only after Start fresh and a yes.
    const asked = await first.turnOnBackup(mia.viewer, "passkey");
    if (asked.ok || asked.why !== "stored") throw new Error("not asked");
    await first.startFresh(mia.viewer);
    await expect(first.turnOnBackup(mia.viewer, "passkey", asked.stored.keyId)).resolves.toMatchObject({ ok: true, stored: true });
    expect((await row()).data).toMatchObject({ passkey_id: expect.any(String), passkey_sealed_key: expect.any(String) });

    const second = mia.newPhone(passkeys);
    await expect(second.setUpMessages(mia.viewer)).resolves.toEqual({ ok: true });
    await expect(second.backupPrompt(mia.viewer)).resolves.toBe("restore");
    await expect(second.restoreWithPasskey(mia.viewer)).resolves.toEqual({ ok: true });

    const server = createMessagesServer(mia.client);
    const { orgId, userId } = mia.viewer;
    const good = await server.storedBackup(orgId, userId);
    if (!good || good === "none" || good.passkeys.length !== 1) throw new Error("no passkey stored");
    const [passkey] = good.passkeys;
    // A write that doesn't name the stored backup leaves it, by the table's own key.
    await expect(server.replaceBackup(orgId, userId, randomUUID(), new Uint8Array([1]), [], [])).resolves.toBe("changed");
    await expect(server.replaceBackup(orgId, userId, randomUUID(), new Uint8Array([1]), [], [randomUUID()])).resolves.toBe("changed");
    await expect(server.storedBackup(orgId, userId)).resolves.toEqual(good);
    await expect(server.savePasskey(orgId, userId, good.keyId, { ...passkey, id: "b3RoZXI" })).resolves.toBe(true);
    await expect(server.storedBackup(orgId, userId)).resolves.toEqual({ ...good, passkeys: [passkey, { ...passkey, id: "b3RoZXI" }] });
    // Versions that know of one passkey still find the first.
    expect((await row()).data).toMatchObject({ passkey_id: passkey.id });
    // A damaged copy is put back by the phone that opened it, and the other is left alone.
    await expect(server.savePasskey(orgId, userId, good.keyId, { ...passkey, sealed: passkey.sealed.map((b) => b ^ 1) })).resolves.toBe(true);
    await second.backupPrompt(mia.viewer);
    const storedNow = async () => {
      const stored = await server.storedBackup(orgId, userId);
      return stored && stored !== "none" ? stored.passkeys : [];
    };
    const both = expect.arrayContaining([passkey, { ...passkey, id: "b3RoZXI" }]);
    for (let tries = 0; tries < 50 && !both.asymmetricMatch(await storedNow()); tries += 1) await wait(100);
    await expect(storedNow()).resolves.toEqual(both);

    const old = await mia.client
      .from("messages_backups")
      .update({ key_id: randomUUID(), ciphertext: "\\x01" })
      .eq("org_id", mia.viewer.orgId)
      .eq("profile_id", mia.viewer.userId)
      .select("updated_at");
    expect(old.data).toHaveLength(1);
    expect((await row()).data).toEqual({ passkey_id: null, passkey_sealed_key: null });
    await expect(second.makeNewKey(mia.viewer)).resolves.toEqual({ ok: false, why: "changed" });

    // Turning off deletes only a backup under the ids it names.
    const now = await server.storedBackup(orgId, userId);
    if (!now || now === "none") throw new Error("no backup stored");
    await expect(first.turnOffBackup(mia.viewer)).resolves.toEqual({ ok: true, another: true });
    await expect(server.storedBackup(orgId, userId)).resolves.toEqual(now);
    await expect(server.deleteBackup(orgId, userId, [])).resolves.toBe("another");
    await expect(server.deleteBackup(orgId, userId, [randomUUID(), now.keyId])).resolves.toBe("gone");
    await expect(server.storedBackup(orgId, userId)).resolves.toBe("none");
    await expect(server.deleteBackup(orgId, userId, [now.keyId])).resolves.toBe("gone");
  });
});
