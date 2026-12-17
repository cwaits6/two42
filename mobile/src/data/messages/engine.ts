import { logWarn } from "@/log";

import { decodeBody, encodeBody, type Body } from "./content";
import { mlsCode, type Mls, type OpenDevice } from "./device";
import type { MessageFiles } from "./files";
import { fromBytea, groupIdOf, identityOf, readIdentity, toBytea } from "./identity";
import { MESSAGES_ROUTE, type Claimed, type MessagesServer, type ServerRow, type Stored } from "./server";
import {
  addOwn,
  applyBody,
  emptyConversation,
  markAllRead,
  markSent,
  NO_GROUP,
  setStatus,
  unsent,
  type ConversationFile,
  type StoredMessage,
} from "./store";

type Kind = "direct" | "chat";

/**
 * Rows asked for at a time. What a page opened is saved before the next is
 * asked for, because a message opens once: a phone that stops mid-page can
 * lose at most this many messages' text.
 */
export const FETCH_PAGE = 25;
/** Typing… is sent at most this often, and shown for a little longer than that. */
export const TYPING_EVERY_MS = 5000;
export const TYPING_SHOWN_MS = 7000;
const ATTEMPTS = 3;

export type EngineDeps = {
  profileId: string;
  orgId: string;
  mls: Mls;
  files: MessageFiles;
  server: MessagesServer;
  device: OpenDevice;
  now: () => Date;
  newId: () => string;
  /** Runs `run` after `ms`; returns the cancel. */
  later: (run: () => void, ms: number) => () => void;
  /** A conversation's messages, people typing or state changed. */
  onChange: (conversationId: string) => void;
};

export type Engine = ReturnType<typeof createEngine>;

function warn(what: string, error: unknown, step: string, conversationId: string): void {
  // The module's failure code only: nothing of a key, a message or a state.
  logWarn(what, { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step, ids: { conversation_id: conversationId } });
}

/** Whether this phone can encrypt for the conversation now. */
export function canSend(file: ConversationFile): boolean {
  return file.group.groupId !== null && !file.group.staged && file.group.epoch > 0;
}

/**
 * One person's conversations on this phone: catching up with the server's
 * rows, carrying membership changes into each MLS group, and sending. Every
 * step for one conversation runs after the one before it, so its file and its
 * group never see two writers.
 */
export function createEngine(deps: EngineDeps) {
  const { mls, files, server, device, profileId } = deps;
  const handle = device.handle;
  const cache = new Map<string, ConversationFile>();
  const queues = new Map<string, Promise<unknown>>();
  const typing = new Map<string, Map<string, number>>();
  const typingSent = new Map<string, number>();

  function queued<T>(id: string, run: () => Promise<T>): Promise<T> {
    const next = (queues.get(id) ?? Promise.resolve()).then(run, run);
    queues.set(id, next.catch(() => undefined));
    return next;
  }

  async function load(id: string, kind: Kind): Promise<ConversationFile> {
    let file = cache.get(id);
    if (!file) {
      file = (await files.conversation(id)) ?? emptyConversation(kind, deps.now().toISOString());
      cache.set(id, file);
    }
    return file;
  }

  // Conversations whose file failed to save: what they opened is held in memory until a write lands.
  const unsaved = new Set<string>();

  // Set at sign-out: work still waiting on the network must not write a file back after the wipe.
  let closed = false;
  const writing = new Set<Promise<void>>();

  async function save(id: string, file: ConversationFile): Promise<void> {
    if (closed) return;
    unsaved.add(id);
    const write = files.saveConversation(id, file);
    writing.add(write);
    try {
      await write;
    } finally {
      writing.delete(write);
    }
    unsaved.delete(id);
  }

  const group = (file: ConversationFile): Uint8Array | null => fromBytea(file.group.groupId);

  async function dropStaged(file: ConversationFile): Promise<void> {
    const gid = group(file);
    if (gid && file.group.staged) await mls.clearPendingCommit(handle, gid, null);
    file.group.staged = false;
  }

  function showTyping(id: string, person: string, sentAt: string): boolean {
    const until = Date.parse(sentAt) + TYPING_SHOWN_MS;
    const left = until - deps.now().getTime();
    if (!(left > 0)) return false;
    const people = typing.get(id) ?? new Map<string, number>();
    typing.set(id, people);
    people.set(person, until);
    deps.later(() => {
      if (people.get(person) === until) {
        people.delete(person);
        deps.onChange(id);
      }
    }, left);
    return true;
  }

  async function join(id: string, file: ConversationFile, row: ServerRow): Promise<boolean> {
    // A commit staged here lost to the one this welcome came with.
    await dropStaged(file);
    let gid: Uint8Array | null = null;
    try {
      gid = await mls.joinFromWelcome(handle, row.bytes);
    } catch (error) {
      // A phone that stopped between joining and saving is already in the group its maker named.
      const named = row.senderDeviceId ? groupIdOf(id, row.senderDeviceId) : null;
      if (named) {
        try {
          await mls.groupMembers(handle, named);
          gid = named;
        } catch {
          gid = null;
        }
      }
      if (!gid) {
        file.unopened += 1;
        warn("Welcome would not open", error, "join_from_welcome", id);
        return false;
      }
    }
    file.group = { groupId: toBytea(gid), epoch: row.epoch, staged: false };
    return true;
  }

  async function applyCommit(id: string, file: ConversationFile, row: ServerRow): Promise<boolean> {
    const gid = group(file);
    const mine = row.senderDeviceId === device.deviceId;
    if (!gid) return false;
    // This phone's own commit, merged when the server answered.
    if (mine && !file.group.staged && row.epoch < file.group.epoch) return false;
    if (!mine && file.group.epoch === 0) {
      // The group made here lost the first commit; the winner's welcome follows.
      await dropStaged(file);
      file.group = { ...NO_GROUP };
      return false;
    }
    try {
      const applied = await mls.processMessage(handle, gid, row.bytes);
      if (applied.kind === "removed") {
        file.group = { ...NO_GROUP };
        return true;
      }
      file.group.epoch = Number(applied.epoch);
      file.group.staged = false;
      return true;
    } catch (error) {
      file.unopened += 1;
      warn("Commit would not apply", error, "process_commit", id);
      return false;
    }
  }

  async function open(id: string, file: ConversationFile, row: ServerRow): Promise<boolean> {
    // This phone can't open what it sent; its text is already here.
    if (row.senderDeviceId === device.deviceId) return markSent(file, row.id, row.seq, row.at);
    const gid = group(file);
    if (!gid || file.group.epoch === 0) {
      file.joinedLate = true;
      return false;
    }
    let opened;
    try {
      opened = await mls.processMessage(handle, gid, row.bytes);
    } catch (error) {
      file.unopened += 1;
      warn("Message would not open", error, "process_message", id);
      return false;
    }
    if (opened.kind !== "application") return false;
    const who = readIdentity(opened.senderIdentity);
    // The device the group says sent it has to be the one the server stored it for.
    if (!who || (row.senderDeviceId !== null && who.deviceId !== row.senderDeviceId)) {
      file.unopened += 1;
      return false;
    }
    const body = decodeBody(opened.plaintext);
    if (!body) return false;
    if (body.k === "typing") return who.profileId !== profileId && showTyping(id, who.profileId, row.at);
    if (body.k === "text") typing.get(id)?.delete(who.profileId);
    const changed = applyBody(file, { id: row.id, sender: who.profileId, at: row.at, seq: row.seq }, body);
    if (body.k === "seen" && who.profileId === profileId) {
      // Read on the person's other phone.
      const seq = file.messages.find((m) => m.id === body.target)?.seq ?? 0;
      if (seq > file.readSeq) {
        file.readSeq = seq;
        return true;
      }
    }
    return changed;
  }

  async function take(id: string, file: ConversationFile, row: ServerRow): Promise<boolean> {
    file.serverEpoch = Math.max(file.serverEpoch, row.type === "commit" ? row.epoch + 1 : row.epoch);
    switch (row.type) {
      case "welcome":
        return join(id, file, row);
      case "commit":
        return applyCommit(id, file, row);
      case "application":
        return open(id, file, row);
      default:
        return false;
    }
  }

  /** Brings the conversation up to the server's newest row. False when the server couldn't be read. */
  async function catchUp(id: string, file: ConversationFile): Promise<boolean> {
    let changed = false;
    if (unsaved.has(id)) {
      await save(id, file);
      changed = true;
    }
    for (;;) {
      const rows = await server.fetch(id, device.deviceId, file.cursor, FETCH_PAGE);
      if (rows === null) {
        if (changed) deps.onChange(id);
        return false;
      }
      for (const row of rows) {
        if (row.seq <= file.cursor) continue;
        changed = (await take(id, file, row)) || changed;
        file.cursor = row.seq;
        // A join or a commit moves the group in the module's store at once, so the file follows at once.
        if (row.type !== "application") await save(id, file);
      }
      if (rows.length > 0) await save(id, file);
      if (rows.length < FETCH_PAGE) break;
    }
    if (changed) deps.onChange(id);
    return true;
  }

  async function settleCommit(id: string, file: ConversationFile, gid: Uint8Array, commit: Uint8Array, stored: Stored) {
    if (stored.ok) {
      file.group.epoch = Number(await mls.mergePendingCommit(handle, gid, commit));
      file.group.staged = false;
      file.serverEpoch = Math.max(file.serverEpoch, file.group.epoch);
    } else if (stored.why !== "failed") {
      // The server is known to have stored nothing of it.
      await mls.clearPendingCommit(handle, gid, commit);
      file.group.staged = false;
      if (stored.why === "epoch") file.serverEpoch = Math.max(file.serverEpoch, file.group.epoch + 1);
      if (file.group.epoch === 0) file.group = { ...NO_GROUP };
    }
    // With no answer the commit stays staged: the next catch-up merges it if the server has it.
    await save(id, file);
  }

  /** The conversation's first commit: a group made here, with every phone the others have set up. */
  async function firstCommit(id: string, file: ConversationFile): Promise<void> {
    const people = await server.people(id);
    if (!people) return;
    const claimed: Claimed[] = [];
    for (const person of people) {
      if (person === profileId) continue;
      const theirs = await server.claim(id, person);
      if (theirs === null) return;
      claimed.push(...theirs);
    }
    // Nobody else's phone has set up Messages: what was written waits here.
    if (claimed.length === 0) return;
    for (const other of (await server.ownDeviceIds(deps.orgId, profileId)) ?? []) {
      if (other !== device.deviceId) claimed.push(...((await server.claim(id, profileId, other)) ?? []));
    }

    const gid = groupIdOf(id, device.deviceId);
    try {
      await mls.createGroup(handle, gid);
    } catch (error) {
      if (mlsCode(error) !== "group_exists") throw error;
      // Left by an attempt the server never stored: it is still at its first epoch.
      await mls.clearPendingCommit(handle, gid, null);
    }
    file.group = { groupId: toBytea(gid), epoch: 0, staged: true };
    await save(id, file);
    let staged;
    try {
      staged = await mls.addMembers(handle, gid, claimed.map((c) => c.keyPackage));
    } catch (error) {
      file.group = { ...NO_GROUP };
      await save(id, file);
      warn("First commit not staged", error, "add_members", id);
      return;
    }
    const stored = await server.commit(id, device.deviceId, 0, staged.commit, claimed.map((c) => c.deviceId), staged.welcome, []);
    await settleCommit(id, file, gid, staged.commit, stored);
  }

  /** Carries the membership changes the server queued into the group: adds, then removals. */
  async function pendingChanges(id: string, file: ConversationFile): Promise<void> {
    const gid = group(file);
    if (!gid) return;
    const changes = await server.pendingChanges(deps.orgId, id);
    if (!changes || changes.length === 0) return;
    const members = (await mls.groupMembers(handle, gid)).flatMap((m) => readIdentity(m) ?? []);
    const inGroup = new Set(members.map((m) => m.deviceId));

    const add: Claimed[] = [];
    const added: string[] = [];
    for (const change of changes) {
      if (change.change !== "add") continue;
      if (change.deviceId && inGroup.has(change.deviceId)) continue;
      const theirs = await server.claim(id, change.profileId, change.deviceId ?? undefined);
      if (theirs === null) continue;
      const fresh = theirs.filter((c) => !inGroup.has(c.deviceId) && !add.some((a) => a.deviceId === c.deviceId));
      add.push(...fresh);
      // A device with no key package left stays queued for a later commit.
      if (!change.deviceId || fresh.length > 0) added.push(change.id);
    }
    if (add.length > 0) {
      const staged = await mls.addMembers(handle, gid, add.map((c) => c.keyPackage));
      file.group.staged = true;
      await save(id, file);
      const stored = await server.commit(id, device.deviceId, file.group.epoch, staged.commit, add.map((c) => c.deviceId), staged.welcome, added);
      await settleCommit(id, file, gid, staged.commit, stored);
      if (!stored.ok) return;
      // Whoever just joined can't open the message that named the chat.
      if (file.kind === "chat" && file.name) file.nameToSend = file.name;
    }

    const gone: Uint8Array[] = [];
    const removed: string[] = [];
    for (const change of changes) {
      if (change.change !== "remove") continue;
      const theirs = members.filter(
        (m) => m.deviceId !== device.deviceId && (change.deviceId ? m.deviceId === change.deviceId : m.profileId === change.profileId),
      );
      for (const m of theirs) gone.push(identityOf(m.profileId, m.deviceId));
      if (theirs.length > 0) removed.push(change.id);
    }
    if (gone.length > 0) {
      const staged = await mls.removeMembers(handle, gid, gone);
      file.group.staged = true;
      await save(id, file);
      const stored = await server.commit(id, device.deviceId, file.group.epoch, staged.commit, [], null, removed);
      await settleCommit(id, file, gid, staged.commit, stored);
    }
  }

  /**
   * Leaves the group ready to send in, as far as this phone can: settles a
   * commit left staged, makes the first commit when `first`, and commits what
   * the server queued. Only ever after a catch-up that reached the server:
   * a staged commit is dropped on the strength of what that catch-up read.
   */
  async function settle(id: string, file: ConversationFile, first: boolean): Promise<void> {
    try {
      if (file.group.staged) {
        // The catch-up before this found neither it nor a commit that beat it: the server has no trace of it.
        await dropStaged(file);
        if (file.group.epoch === 0) file.group = { ...NO_GROUP };
        await save(id, file);
      }
      if (!file.group.groupId) {
        if (first && file.serverEpoch === 0) await firstCommit(id, file);
        return;
      }
      await pendingChanges(id, file);
    } catch (error) {
      warn("Membership change not committed", error, "settle", id);
    }
  }

  async function encryptAndStore(id: string, file: ConversationFile, body: Body, rowId: string | null): Promise<Stored> {
    const gid = group(file);
    if (!gid || !canSend(file)) return { ok: false, why: "epoch" };
    let ciphertext: Uint8Array;
    try {
      ciphertext = await mls.encrypt(handle, gid, encodeBody(body));
    } catch (error) {
      warn("Message not encrypted", error, "encrypt", id);
      return { ok: false, why: mlsCode(error) === "storage" ? "failed" : "epoch" };
    }
    return server.send(id, device.deviceId, file.group.epoch, ciphertext, rowId);
  }

  /** Catches up and settles. False when the server couldn't be reached, and then nothing was settled. */
  async function ready(id: string, file: ConversationFile, first: boolean): Promise<boolean> {
    if (!(await catchUp(id, file))) return false;
    await settle(id, file, first);
    return true;
  }

  async function sendName(id: string, file: ConversationFile): Promise<void> {
    if (!file.nameToSend) return;
    const name = file.nameToSend;
    const stored = await encryptAndStore(id, file, { k: "name", name }, null);
    if (stored.ok && file.nameToSend === name) file.nameToSend = null;
  }

  /** Sends what the viewer wrote and the server doesn't have, oldest first. */
  async function flush(id: string, file: ConversationFile): Promise<void> {
    if (unsent(file).length === 0 && !file.nameToSend) return;
    const fail = () => {
      for (const m of unsent(file)) setStatus(file, m.id, "failed");
    };
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (!canSend(file) && !(await ready(id, file, true))) {
        fail();
        break;
      }
      if (!canSend(file)) {
        // Another phone's first commit beat this one's: its welcome is a catch-up away.
        if (file.serverEpoch > 0 && attempt === 0) continue;
        // Reached the server, and no phone can let this one in, or be let in, yet.
        for (const m of unsent(file)) setStatus(file, m.id, "waiting");
        break;
      }
      await sendName(id, file);
      let behind = false;
      for (const m of unsent(file)) {
        setStatus(file, m.id, "sending");
        const stored = await encryptAndStore(id, file, { k: "text", text: m.text, mentions: m.mentions }, m.id);
        if (stored.ok) {
          markSent(file, m.id, stored.seq, null);
          continue;
        }
        if (stored.why === "epoch" && attempt < ATTEMPTS - 1) behind = true;
        // One failure holds the rest back too, so they arrive in the order they were written.
        else fail();
        break;
      }
      if (!behind) break;
      if (!(await ready(id, file, false))) {
        fail();
        break;
      }
    }
    await save(id, file);
    deps.onChange(id);
  }

  /** Sends one body and applies it here once the server has it. */
  async function post(id: string, file: ConversationFile, body: Body): Promise<boolean> {
    const rowId = deps.newId();
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (!canSend(file) && !((await ready(id, file, true)) && canSend(file))) return false;
      const stored = await encryptAndStore(id, file, body, rowId);
      if (stored.ok) {
        applyBody(file, { id: rowId, sender: profileId, at: deps.now().toISOString(), seq: stored.seq }, body);
        await save(id, file);
        deps.onChange(id);
        return true;
      }
      if (stored.why !== "epoch" || !(await ready(id, file, false))) return false;
    }
    return false;
  }

  return {
    /** The conversation's file, read from the phone the first time. */
    file: (id: string, kind: Kind) => queued(id, () => load(id, kind)),

    /** Catches up, commits what is waiting, and sends what is waiting. */
    sync: (id: string, kind: Kind) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const reached = await ready(id, file, unsent(file).length > 0 || file.nameToSend !== null);
        if (reached) await flush(id, file);
        return reached;
      }),

    /** Shows the viewer's message at once and sends it. */
    send: (id: string, kind: Kind, text: string, mentions: string[]) => {
      const show = (file: ConversationFile) => {
        // Behind a message that didn't send, it waits for the retry, so the two arrive in order.
        const held = file.messages.some((m) => m.seq === null && m.status === "failed");
        const messageId = deps.newId();
        addOwn(file, messageId, profileId, text, mentions, deps.now().toISOString());
        if (held) setStatus(file, messageId, "failed");
        deps.onChange(id);
        return file;
      };
      // An open conversation's file is in memory, so the message shows before anything
      // already queued, such as a typing notice still waiting on a slow connection.
      const loaded = cache.get(id);
      const shown = loaded ? Promise.resolve(show(loaded)) : queued(id, async () => show(await load(id, kind)));
      return shown.then((file) =>
        queued(id, async () => {
          await save(id, file);
          await flush(id, file);
        }),
      );
    },

    /** Sends a failed message again under the id it has, so the server stores it once. */
    retry: (id: string, kind: Kind, messageId: string) =>
      queued(id, async () => {
        const file = await load(id, kind);
        // Everything held back behind it goes again too, in order.
        const failed = file.messages.filter((m) => m.seq === null && m.status === "failed");
        if (!failed.some((m) => m.id === messageId)) return;
        for (const m of failed) setStatus(file, m.id, "sending");
        deps.onChange(id);
        await flush(id, file);
      }),

    post: (id: string, kind: Kind, body: Body) => queued(id, async () => post(id, await load(id, kind), body)),

    /**
     * Edits or deletes the viewer's own message after any send of it has run:
     * here only, when the server never got it, and as an encrypted change when it did.
     */
    change: (
      id: string,
      kind: Kind,
      messageId: string,
      local: (message: StoredMessage, messages: StoredMessage[]) => void,
      body: Body,
    ) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const message = file.messages.find((m) => m.id === messageId && m.sender === profileId && !m.deleted);
        if (!message) return false;
        if (message.seq !== null) return post(id, file, body);
        local(message, file.messages);
        await save(id, file);
        deps.onChange(id);
        return true;
      }),

    /** Marks the conversation read here and, in a direct message, tells the other person once. */
    markRead: (id: string, kind: Kind) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const { changed, newestOther } = markAllRead(file, profileId);
        if (changed) {
          await save(id, file);
          deps.onChange(id);
        }
        if (kind !== "direct" || !newestOther || newestOther === file.seenSent || !canSend(file)) return;
        const stored = await encryptAndStore(id, file, { k: "seen", target: newestOther }, null);
        if (stored.ok) {
          file.seenSent = newestOther;
          await save(id, file);
        }
      }),

    /** Tells the others the viewer is typing, at most once every few seconds. Never waits behind other work. */
    typing: (id: string) => {
      const file = cache.get(id);
      const now = deps.now().getTime();
      if (!file || !canSend(file) || now - (typingSent.get(id) ?? 0) < TYPING_EVERY_MS) return;
      typingSent.set(id, now);
      void queued(id, () => encryptAndStore(id, file, { k: "typing" }, null)).catch(() => undefined);
    },

    /** The ids of the people typing in the conversation now. */
    typingIn: (id: string): string[] => {
      const now = deps.now().getTime();
      return [...(typing.get(id) ?? [])].filter(([, until]) => until > now).map(([person]) => person);
    },

    /** Names a chat here at once; the others get the name with the first messages. */
    setName: (id: string, name: string) =>
      queued(id, async () => {
        const file = await load(id, "chat");
        file.name = name;
        file.nameToSend = name;
        await save(id, file);
      }),

    /** What the server's list says of the conversation's epoch, for a phone that has read none of its rows. */
    noteEpoch: (id: string, epoch: number) => {
      const file = cache.get(id);
      if (file && epoch > file.serverEpoch) file.serverEpoch = epoch;
    },

    /** Stops every later file write and waits out the ones already started. */
    close: async () => {
      closed = true;
      await Promise.allSettled([...writing]);
    },

    /** Deletes the conversation's messages from this phone. */
    forget: (id: string) =>
      queued(id, async () => {
        cache.delete(id);
        typing.delete(id);
        await files.removeConversation(id);
      }),
  };
}
