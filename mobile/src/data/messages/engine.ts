import { logWarn } from "@/log";

import { decodeBody, encodeBody, isPhotoPath, notifies, type Body } from "./content";
import { mlsCode, type Mls, type OpenDevice } from "./device";
import type { MessageFiles } from "./files";
import { fromBytea, groupIdOf, identityOf, readIdentity, toBytea } from "./identity";
import { MESSAGES_ROUTE, type Claimed, type ChatEvent, type MessagesServer, type PendingChange, type Scope, type ServerRow, type Stored } from "./server";
import {
  addOwn,
  applyBody,
  applyRemoval,
  applyRemovals,
  knowsRemovals,
  emptyConversation,
  isClosed,
  markAllRead,
  markSent,
  NO_GROUP,
  setStatus,
  startFrom,
  textBody,
  unsent,
  type Extras,
  type CommitRequest,
  type ConversationFile,
  type StoredMessage,
  type StoredPhoto,
} from "./store";
import { isShared, type ConversationKind } from "./types";

type Kind = ConversationKind;

/**
 * A row taken in, whether a screen shows anything new; `retry` when the
 * module could not save, so nothing changed and the same row is taken again;
 * `recheck` when its sender has to be checked against a fresh fetch of it.
 */
type Taken = boolean | "retry" | "recheck";

/**
 * What one catch-up has read of who owns which device, so it reads each at
 * most once. `through`: the newest row the server had stored when the devices were read.
 */
type Read = { devices: boolean; own: boolean; through: number; ownThrough: number };

/**
 * Rows asked for at a time. What a page opened is saved before the next is
 * asked for. The module keeps an opened message's text until that save, so a
 * phone that stops mid-page opens the same rows again on the next catch-up.
 */
export const FETCH_PAGE = 25;
/** Typing… is sent at most this often, and shown for a little longer than that. */
export const TYPING_EVERY_MS = 5000;
export const TYPING_SHOWN_MS = 7000;
const ATTEMPTS = 3;
/** A photo upload still running after this ends as Not sent, so it doesn't hold up the conversation's other work. */
export const PHOTO_UPLOAD_TIMEOUT_MS = 60_000;

/** False once `ms` pass; the upload itself carries on, and a retry finds its file already stored. */
function withinTime(upload: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([upload, late]).finally(() => clearTimeout(timer));
}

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
  /** Stores the viewer's photos and removes opened copies; absent where photos can't be sent. */
  photos?: {
    upload(conversationId: string, photo: StoredPhoto): Promise<boolean>;
    drop(conversationId: string, fileIds: string[]): Promise<void>;
    forget(conversationId: string): void;
    /** Removes the viewer's own uploaded files from storage. */
    removeStored?(keys: string[]): Promise<unknown>;
  };
  /** A conversation's messages, people typing or state changed. */
  onChange: (conversationId: string) => void;
};

export type Engine = ReturnType<typeof createEngine>;

function warn(what: string, error: unknown, step: string, conversationId: string): void {
  // The module's failure code only: nothing of a key, a message or a state.
  logWarn(what, { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step, ids: { conversation_id: conversationId } });
}

/** A staged commit that let people in is stored: whoever joined can't open the message that named the chat. */
function nameForJoined(file: ConversationFile): void {
  if ((file.group.unanswered?.welcomeDeviceIds.length ?? 0) > 0 && file.kind === "chat" && file.name) file.nameToSend = file.name;
}

function unstage(file: ConversationFile): void {
  file.group.staged = false;
  file.group.unanswered = null;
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
  // The groups whose opened messages the module keeps until the conversation's file is saved.
  const keptOpen = new Map<string, Set<string>>();
  // Conversations whose leftover kept text this engine has already cleared.
  const swept = new Set<string>();
  // Rows waiting to be fetched again, by conversation: the module opens a message once, so their text is kept until they are taken.
  const rechecking = new Map<string, Set<string>>();
  // This person's own devices, as the server lists them.
  let ownDevices: Set<string> | null = null;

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
  // Deleted from this phone: a screen still open on one writes nothing back until the list names it again.
  const forgotten = new Set<string>();

  async function save(id: string, file: ConversationFile): Promise<void> {
    if (closed || forgotten.has(id)) return;
    if (file.dropped.length > 0 && deps.photos) {
      // Removed before the file says so: a copy left by a failed removal goes with the conversation.
      const ids = file.dropped;
      file.dropped = [];
      await deps.photos.drop(id, ids).catch(() => undefined);
      if (closed) return;
    }
    unsaved.add(id);
    const write = files.saveConversation(id, file);
    writing.add(write);
    try {
      await write;
    } finally {
      writing.delete(write);
    }
    unsaved.delete(id);
    await forgetKept(id);
  }

  /** The text of what was opened is in the saved file now, so the module need not keep it. */
  async function forgetKept(id: string): Promise<void> {
    const groups = keptOpen.get(id);
    if (!groups || groups.size === 0 || (rechecking.get(id)?.size ?? 0) > 0) return;
    keptOpen.delete(id);
    for (const g of groups) {
      const gid = fromBytea(g);
      if (!gid) continue;
      try {
        await mls.forgetOpened(handle, gid);
      } catch (error) {
        // Kept a little longer: the next save of the conversation forgets it.
        const left = keptOpen.get(id) ?? new Set<string>();
        left.add(g);
        keptOpen.set(id, left);
        warn("Opened messages not forgotten", error, "forget_opened", id);
      }
    }
  }

  function keep(id: string, groupId: string): void {
    const groups = keptOpen.get(id) ?? new Set<string>();
    groups.add(groupId);
    keptOpen.set(id, groups);
  }

  const group = (file: ConversationFile): Uint8Array | null => fromBytea(file.group.groupId);

  async function dropStaged(file: ConversationFile): Promise<void> {
    const gid = group(file);
    if (gid && file.group.staged) await mls.clearPendingCommit(handle, gid, null);
    unstage(file);
  }

  /** Records who each device in the conversation is registered to; a device no longer listed stays known as gone. */
  async function readDevices(id: string, file: ConversationFile, read: Read, through: number): Promise<boolean> {
    const listed = await server.conversationDevices(id);
    if (!listed) return false;
    for (const [deviceId, known] of Object.entries(file.devices)) {
      if (!listed.has(deviceId)) file.devices[deviceId] = { p: known.p, gone: true };
    }
    for (const [deviceId, person] of listed) file.devices[deviceId] = { p: person };
    file.devicesStale = false;
    read.devices = true;
    read.through = through;
    return true;
  }

  /**
   * Reads who owns the devices a page's messages came from, when this phone
   * can't already vouch for one, so each message is checked without a call.
   * False when that couldn't be read: the page waits for the next catch-up.
   */
  async function knowSenders(id: string, file: ConversationFile, rows: ServerRow[], read: Read): Promise<boolean> {
    const messages = rows.filter((r) => r.type === "application" && r.seq > file.cursor && r.senderDeviceId !== device.deviceId);
    if (messages.length === 0) return true;
    const unknown = messages.filter((r) => r.senderDeviceId && (!file.devices[r.senderDeviceId] || file.devices[r.senderDeviceId].gone));
    // A device read earlier in this catch-up can't list one that joined after that read.
    // A row whose sender the server cleared is believed only from a device read as gone, and a device listed
    // at an earlier page's read can be removed before a later page, so such a row needs a read made after it.
    const needed =
      (file.devicesStale && !read.devices) ||
      [...unknown, ...messages.filter((r) => r.senderDeviceId === null)].some((r) => !read.devices || r.seq > read.through);
    if (needed && !(await readDevices(id, file, read, rows[rows.length - 1].seq))) return false;
    const mine = messages.filter((r) => r.senderDeviceId && file.devices[r.senderDeviceId]?.p === profileId && !ownDevices?.has(r.senderDeviceId));
    // Like the devices: a list read earlier in this catch-up can't name a phone of theirs added after it.
    if (mine.some((r) => !read.own || r.seq > read.ownThrough)) {
      const own = await server.ownDeviceIds(deps.orgId, profileId);
      if (!own) return false;
      // Added to, never replaced: another conversation's catch-up may have read a newer list meanwhile.
      ownDevices = new Set([...(ownDevices ?? []), ...own]);
      read.own = true;
      read.ownThrough = rows[rows.length - 1].seq;
    }
    return true;
  }

  /**
   * Whether the person an opened message's credential names is the one the
   * server registered its device to. A member's phone writes its own
   * credential, so the group alone can't tell a real sender from one named
   * by someone else.
   */
  function vouched(file: ConversationFile, who: { profileId: string; deviceId: string }, sentFrom: string | null): boolean {
    // The device the group says sent it has to be the one the server stored it for.
    if (sentFrom !== null && who.deviceId !== sentFrom) return false;
    const known = file.devices[who.deviceId];
    if (!known || known.p !== who.profileId) return false;
    // The server clears the sender of a removed device's rows, so only a device it no longer lists can have sent one.
    // A listed device can't: believing it would let a member forge a leaf, then remove their own phone.
    if (sentFrom === null) return known.gone === true;
    if (known.gone) return false;
    return who.profileId !== profileId || (ownDevices?.has(who.deviceId) ?? false);
  }

  /** Drops a claimed key package whose credential names anyone but the device and person it was claimed for. */
  async function vouchedPackages(id: string, claimed: Claimed[], person: string): Promise<Claimed[]> {
    const kept: Claimed[] = [];
    for (const c of claimed) {
      let who: { profileId: string; deviceId: string } | null = null;
      try {
        who = readIdentity(await mls.keyPackageIdentity(c.keyPackage));
      } catch (error) {
        warn("Key package would not open", error, "key_package_identity", id);
        continue;
      }
      if (who && who.profileId === person && who.deviceId === c.deviceId) kept.push(c);
      else warn("Key package names another device", null, "key_package_identity", id);
    }
    return kept;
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

  async function joinedBefore(id: string, file: ConversationFile, sender: string | null): Promise<Uint8Array | null> {
    const tried = new Set<string>();
    const tryEach = async (deviceIds: Iterable<string>): Promise<Uint8Array | null> => {
      for (const deviceId of deviceIds) {
        if (tried.has(deviceId)) continue;
        tried.add(deviceId);
        const named = groupIdOf(id, deviceId);
        try {
          const members = await membersNow(named);
          // One this phone made and is alone in lost the first commit: nobody else is in it.
          if (members.some((m) => m.deviceId === device.deviceId) && (deviceId !== device.deviceId || members.length > 1)) return named;
        } catch {
          // Not a group this phone is in.
        }
      }
      return null;
    };
    const found = await tryEach([...(sender ? [sender] : []), device.deviceId, ...Object.keys(file.devices)]);
    if (found) return found;
    const listed = await server.conversationDevices(id);
    return listed ? tryEach(listed.keys()) : null;
  }

  /**
   * The epoch the module holds a group at, read by sealing an empty message nobody is sent and handing
   * it back: the module has no call that only reads it. Null while a commit is staged.
   */
  async function epochNow(id: string, gid: Uint8Array): Promise<number | null> {
    try {
      const own = await mls.processMessage(handle, gid, await mls.encrypt(handle, gid, new Uint8Array()));
      keep(id, toBytea(gid));
      return Number(own.epoch);
    } catch (error) {
      if (mlsCode(error) === "storage") throw error;
      return null;
    }
  }

  async function join(id: string, file: ConversationFile, row: ServerRow): Promise<Taken> {
    // A commit staged here lost to the one this welcome came with.
    await dropStaged(file);
    let gid: Uint8Array | null = null;
    let epoch = row.epoch;
    try {
      gid = await mls.joinFromWelcome(handle, row.bytes);
    } catch (error) {
      if (mlsCode(error) === "storage") return "retry";
      // A phone that stopped between joining and saving is already in the group, named after the device
      // that made it, which needn't be the one that sent this welcome.
      gid = await joinedBefore(id, file, row.senderDeviceId);
      if (!gid) {
        file.unopened += 1;
        warn("Welcome would not open", error, "join_from_welcome", id);
        return false;
      }
      // It may have applied commits after this welcome already, for a conversation since deleted from the phone.
      try {
        epoch = (await epochNow(id, gid)) ?? row.epoch;
      } catch {
        return "retry";
      }
    }
    file.group = { groupId: toBytea(gid), epoch, staged: false, unanswered: null };
    file.devicesStale = true;
    return true;
  }

  /**
   * Finds the group this phone made again from its own stored first commit, for a conversation deleted
   * from the phone and joined again: a maker has no welcome to find it by. The commits it has not applied
   * then bring the group on, to the one that took this phone out. A group that lost the first commit has no such row.
   */
  async function findMade(id: string, file: ConversationFile): Promise<void> {
    const named = groupIdOf(id, device.deviceId);
    try {
      if (!(await membersNow(named)).some((m) => m.deviceId === device.deviceId)) return;
    } catch (error) {
      if (mlsCode(error) !== "unknown_group") throw error;
      return;
    }
    const epoch = (await epochNow(id, named)) ?? 0;
    // At its first epoch it is staged, as if its answer was never read: applying the row merges the commit.
    file.group = { groupId: toBytea(named), epoch, staged: epoch === 0, unanswered: null };
    file.devicesStale = true;
  }

  async function applyCommit(id: string, file: ConversationFile, row: ServerRow): Promise<Taken> {
    const mine = row.senderDeviceId === device.deviceId;
    if (mine && row.epoch === 0 && !file.group.groupId) {
      try {
        await findMade(id, file);
      } catch (error) {
        if (mlsCode(error) === "storage") return "retry";
        warn("Group made here not found", error, "find_made", id);
      }
    }
    const gid = group(file);
    if (!gid) return false;
    // Applied already: this phone's own when the server answered, or any from before the conversation was deleted here.
    if (!file.group.staged && row.epoch < file.group.epoch) return false;
    if (!mine && file.group.epoch === 0) {
      // The group made here lost the first commit; the winner's welcome follows.
      await dropStaged(file);
      file.group = { ...NO_GROUP };
      return false;
    }
    try {
      const applied = await mls.processMessage(handle, gid, row.bytes);
      // What the commit came to is kept by the module until the file holding it is saved.
      if (file.group.groupId) keep(id, file.group.groupId);
      if (applied.kind === "removed") {
        file.group = { ...NO_GROUP };
        // They may be back in an event's chat already, with the messages from before still here.
        // Not read, the server's list says the same later.
        const event = file.kind === "event" ? await server.chatEvent(id) : null;
        if (event) startFrom(file, event.since);
        return true;
      }
      file.group.epoch = Number(applied.epoch);
      if (applied.kind === "own") nameForJoined(file);
      unstage(file);
      // A commit can let in a device the conversation's list of devices doesn't name yet.
      file.devicesStale = true;
      return true;
    } catch (error) {
      if (mlsCode(error) === "storage") return "retry";
      if (mine && file.group.staged && row.epoch === file.group.epoch) return mergeOwn(id, file, gid, row.bytes, row.epoch);
      file.unopened += 1;
      warn("Commit would not apply", error, "process_commit", id);
      return false;
    }
  }

  /**
   * This phone's own staged commit, which the server stored. The module may
   * have merged it already, by an app that stopped before saving the file.
   */
  async function mergeOwn(id: string, file: ConversationFile, gid: Uint8Array, commit: Uint8Array, epoch: number): Promise<Taken> {
    try {
      file.group.epoch = Number(await mls.mergePendingCommit(handle, gid, commit));
    } catch (error) {
      if (mlsCode(error) === "storage") return "retry";
      if (mlsCode(error) !== "no_pending_commit") {
        file.unopened += 1;
        warn("Commit would not apply", error, "merge_commit", id);
        return false;
      }
      file.group.epoch = epoch + 1;
    }
    nameForJoined(file);
    unstage(file);
    file.devicesStale = true;
    return true;
  }

  async function open(id: string, file: ConversationFile, row: ServerRow, recheck: boolean): Promise<Taken> {
    // Sent before the person came into the event's chat, though keys from an earlier stay could still open it.
    if (row.seq <= file.since) {
      markSent(file, row.id, row.seq, row.at);
      delete file.posted[row.id];
      file.joinedLate = true;
      return startFrom(file, file.since);
    }
    // This phone can't open what it sent; its text is already here.
    if (row.senderDeviceId === device.deviceId) {
      // A change whose send lost its answer: stored after all, so it applies here too.
      const posted = file.posted[row.id];
      if (!posted) return markSent(file, row.id, row.seq, row.at);
      delete file.posted[row.id];
      applyBody(file, { id: row.id, sender: profileId, at: row.at, seq: row.seq }, posted);
      return true;
    }
    const gid = group(file);
    if (!gid || file.group.epoch === 0) {
      file.joinedLate = true;
      return false;
    }
    let opened;
    try {
      opened = await mls.processMessage(handle, gid, row.bytes);
    } catch (error) {
      if (mlsCode(error) === "storage") return "retry";
      file.unopened += 1;
      warn("Message would not open", error, "process_message", id);
      return false;
    }
    if (opened.kind !== "application") return false;
    if (file.group.groupId) keep(id, file.group.groupId);
    const who = readIdentity(opened.senderIdentity);
    // Shown as from nobody: the same as a message that would not open.
    if (!who || !vouched(file, who, row.senderDeviceId)) {
      // A device removed after the page was fetched is read as gone while the row still names it. The server
      // clears that name with the device, so the row fetched again checks like the device's earlier messages.
      if (recheck && row.senderDeviceId !== null && file.devices[row.senderDeviceId]?.gone) return "recheck";
      file.unopened += 1;
      warn("Message sender not the device's person", null, "sender", id);
      return false;
    }
    let body = decodeBody(opened.plaintext);
    if (body?.k === "text" && body.photos) {
      // A photo key outside this conversation would point its readers at files that aren't its own.
      const photos = body.photos.filter((p) => isPhotoPath(p.path, id) && p.path.startsWith(`${deps.orgId}/`));
      body = photos.length > 0 ? { ...body, photos } : body.text ? { k: "text", text: body.text, mentions: body.mentions, ...(body.replyTo && { replyTo: body.replyTo }) } : null;
    }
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

  async function take(id: string, file: ConversationFile, row: ServerRow, recheck: boolean): Promise<Taken> {
    file.serverEpoch = Math.max(file.serverEpoch, row.type === "commit" ? row.epoch + 1 : row.epoch);
    switch (row.type) {
      case "welcome":
        return join(id, file, row);
      case "commit":
        return applyCommit(id, file, row);
      case "application":
        return open(id, file, row, recheck);
      default:
        return false;
    }
  }

  /**
   * Brings the conversation up to the server's newest row. False when the
   * server couldn't be read, or the module couldn't save a row: the cursor
   * stays before that row, and the next catch-up takes it again.
   */
  async function catchUp(id: string, file: ConversationFile): Promise<boolean> {
    let changed = false;
    let reached = true;
    if (unsaved.has(id)) {
      await save(id, file);
      changed = true;
    }
    const read: Read = { devices: false, own: false, through: 0, ownThrough: 0 };
    // Each row is fetched again at most once, so one whose sender never checks out can't hold the cursor.
    const rechecked = new Set<string>();
    pages: for (;;) {
      const rows = await server.fetch(id, device.deviceId, file.cursor, FETCH_PAGE);
      if (rows === null || !(await knowSenders(id, file, rows, read))) {
        reached = false;
        break;
      }
      for (const row of rows) {
        if (row.seq <= file.cursor) continue;
        const taken = await take(id, file, row, !rechecked.has(row.id));
        if (taken !== "retry" && taken !== "recheck") rechecking.get(id)?.delete(row.id);
        if (taken === "retry") {
          await save(id, file);
          reached = false;
          break pages;
        }
        if (taken === "recheck") {
          // Not saved first: a save would make the module forget the opened text the fetch again needs.
          rechecked.add(row.id);
          rechecking.set(id, (rechecking.get(id) ?? new Set<string>()).add(row.id));
          read.devices = false;
          continue pages;
        }
        changed = taken || changed;
        file.cursor = row.seq;
        // The devices were read after the server stored this commit, so they already list whom it let in.
        if (row.type !== "application" && row.seq <= read.through) file.devicesStale = false;
        // A join or a commit moves the group in the module's store at once, so the file follows at once.
        if (row.type !== "application") await save(id, file);
      }
      if (rows.length > 0) await save(id, file);
      if (rows.length < FETCH_PAGE) break;
    }
    if (reached && !swept.has(id) && !unsaved.has(id) && !closed && file.group.groupId) {
      // Text the module kept for an app that stopped after saving the file but before forgetting it:
      // every row up to the server's newest is in the saved file now.
      swept.add(id);
      keep(id, file.group.groupId);
      await forgetKept(id);
    }
    // After the rows, so a message this catch-up opened is hidden in the same pass.
    // A failed read changes nothing: the next catch-up asks again.
    if (reached && !closed) {
      const removed = (await server.removals(deps.orgId, [id]))?.get(id) ?? [];
      if (!knowsRemovals(file, removed)) {
        changed = applyRemovals(file, removed) || changed;
        await save(id, file);
      }
    }
    if (changed) deps.onChange(id);
    return reached;
  }

  /**
   * Acts on the server's answer to a staged commit. `again` is a commit sent
   * a second time, unchanged, after the first send's answer was lost: a
   * refusal of that one can be the server having stored the first.
   */
  async function settleCommit(
    id: string,
    file: ConversationFile,
    gid: Uint8Array,
    commit: Uint8Array,
    stored: Stored,
    again: boolean,
  ) {
    if (stored.ok) {
      try {
        file.group.epoch = Number(await mls.mergePendingCommit(handle, gid, commit));
      } catch (error) {
        // Sent again after a restart: the module merged it before the app stopped, and the file never heard.
        if (!again || mlsCode(error) !== "no_pending_commit") throw error;
        file.group.epoch += 1;
      }
      nameForJoined(file);
      unstage(file);
      file.serverEpoch = Math.max(file.serverEpoch, file.group.epoch);
    } else if (stored.why === "invalid" || (!again && stored.why !== "failed")) {
      // The server is known to have stored nothing of it.
      await mls.clearPendingCommit(handle, gid, commit);
      unstage(file);
      if (stored.why === "epoch") file.serverEpoch = Math.max(file.serverEpoch, file.group.epoch + 1);
      if (file.group.epoch === 0) file.group = { ...NO_GROUP };
    }
    // Otherwise it stays staged: a catch-up merges it once the server has it, or drops it for the commit that won.
    await save(id, file);
  }

  /** Sends a staged commit, saving its request first so the same bytes can go again if the answer is lost. */
  async function sendCommit(
    id: string,
    file: ConversationFile,
    gid: Uint8Array,
    staged: { commit: Uint8Array; welcome: Uint8Array | null },
    welcomeDeviceIds: string[],
    settles: string[],
  ): Promise<Stored> {
    const request: CommitRequest = {
      epoch: file.group.epoch,
      commit: toBytea(staged.commit),
      welcome: staged.welcome ? toBytea(staged.welcome) : null,
      welcomeDeviceIds,
      settles,
    };
    file.group.staged = true;
    file.group.unanswered = request;
    await save(id, file);
    const stored = await server.commit(id, device.deviceId, request.epoch, staged.commit, welcomeDeviceIds, staged.welcome, settles);
    await settleCommit(id, file, gid, staged.commit, stored, false);
    return stored;
  }

  /** What the server is asked about a shared chat by; null for the other kinds, and until the list has named the group or team. */
  function scopeOf(id: string, file: ConversationFile): Scope | null {
    if (file.kind === "event") return { id, kind: "event", groupId: null, teamId: null };
    if (!isShared(file.kind) || !file.of) return null;
    return { id, kind: file.kind, groupId: file.kind === "group" ? file.of : null, teamId: file.kind === "team" ? file.of : null };
  }

  /**
   * Asks the server, once, whether the people whose removals are waiting may remove others' messages,
   * and applies or drops each. A failed read settles none: they wait for the next catch-up.
   */
  async function settleRemovals(id: string, file: ConversationFile): Promise<void> {
    if (file.removals.length === 0) return;
    const scope = scopeOf(id, file);
    if (!scope) return;
    const waiting = [...file.removals];
    const leads = await server.removers(deps.orgId, scope, [...new Set(waiting.map((r) => r.by))]);
    if (!leads) return;
    let changed = false;
    const stored: string[] = [];
    for (const removal of waiting) {
      const confirmed = leads.has(removal.by);
      const target = file.messages.find((m) => m.id === removal.target);
      // Only the uploader can remove a file from storage, so the author's phone does it for a removal too.
      if (confirmed && target && !target.deleted && target.sender === profileId) {
        stored.push(...(target.photos ?? []).filter((p) => p.uploaded).map((p) => p.path));
      }
      changed = applyRemoval(file, removal, confirmed) || changed;
    }
    await save(id, file);
    if (stored.length > 0) void deps.photos?.removeStored?.(stored).catch(() => undefined);
    if (changed) deps.onChange(id);
  }

  /** Everyone a first commit claims key packages for. */
  async function firstPeople(id: string, file: ConversationFile): Promise<string[] | null> {
    if (!isShared(file.kind)) return server.people(deps.orgId, { id, kind: file.kind, groupId: null, teamId: null });
    // Not everyone the chat is for: a claim for someone who can't read the chat, such as a person
    // still pending, is refused, and one refusal ends the commit. Before the first commit this lists exactly
    // the readers who have a phone set up.
    const devices = await server.conversationDevices(id);
    return devices ? [...new Set(devices.values())] : null;
  }

  /** The conversation's first commit: a group made here, with every phone the others have set up. */
  async function firstCommit(id: string, file: ConversationFile): Promise<void> {
    const people = await firstPeople(id, file);
    if (!people) return;
    const claimed: Claimed[] = [];
    for (const person of people) {
      if (person === profileId) continue;
      const theirs = await server.claim(id, person);
      if (theirs === null) return;
      claimed.push(...(await vouchedPackages(id, theirs, person)));
    }
    // Nobody else's phone has set up Messages: what was written waits here.
    if (claimed.length === 0) return;
    for (const other of (await server.ownDeviceIds(deps.orgId, profileId)) ?? []) {
      if (other !== device.deviceId) {
        claimed.push(...(await vouchedPackages(id, (await server.claim(id, profileId, other)) ?? [], profileId)));
      }
    }

    const gid = groupIdOf(id, device.deviceId);
    try {
      await mls.createGroup(handle, gid);
    } catch (error) {
      if (mlsCode(error) !== "group_exists") throw error;
      // Left by an attempt the server never stored: it is still at its first epoch.
      await mls.clearPendingCommit(handle, gid, null);
    }
    file.group = { groupId: toBytea(gid), epoch: 0, staged: true, unanswered: null };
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
    await sendCommit(id, file, gid, staged, claimed.map((c) => c.deviceId), []);
  }

  /**
   * Carries the membership changes the server queued into the group: adds, then removals. In an
   * event's chat removals go first: someone who left and came back has both queued, and the removal
   * is from before they were back.
   */
  async function pendingChanges(id: string, file: ConversationFile): Promise<void> {
    const gid = group(file);
    if (!gid) return;
    const changes = await server.pendingChanges(deps.orgId, id);
    if (!changes || changes.length === 0) return;
    if (file.kind === "event") {
      const spent = await commitRemovals(id, file, gid, changes);
      if (spent) await commitAdds(id, file, gid, changes, spent);
      return;
    }
    // A device queued for removal after it was queued to be added is a member only once the add is in.
    if (await commitAdds(id, file, gid, changes, [])) await commitRemovals(id, file, gid, changes);
  }

  const membersNow = async (gid: Uint8Array) => (await mls.groupMembers(handle, gid)).flatMap((m) => readIdentity(m) ?? []);

  /** `spent`: changes with nothing left to do, settled with this commit. False when the server didn't take it. */
  async function commitAdds(id: string, file: ConversationFile, gid: Uint8Array, changes: PendingChange[], spent: string[]): Promise<boolean> {
    const inGroup = new Set((await membersNow(gid)).map((m) => m.deviceId));

    const add: Claimed[] = [];
    const added: string[] = [];
    for (const change of changes) {
      if (change.change !== "add") continue;
      if (change.deviceId && inGroup.has(change.deviceId)) continue;
      const claimed = await server.claim(id, change.profileId, change.deviceId ?? undefined);
      if (claimed === null) continue;
      const theirs = await vouchedPackages(id, claimed, change.profileId);
      const fresh = theirs.filter((c) => !inGroup.has(c.deviceId) && !add.some((a) => a.deviceId === c.deviceId));
      add.push(...fresh);
      // A device with no key package left stays queued for a later commit.
      if (!change.deviceId || fresh.length > 0) added.push(change.id);
    }
    if (add.length === 0) return true;
    const staged = await mls.addMembers(handle, gid, add.map((c) => c.keyPackage));
    return (await sendCommit(id, file, gid, staged, add.map((c) => c.deviceId), [...added, ...spent])).ok;
  }

  /**
   * Null when the server didn't take the commit; otherwise the removals of people none of whose
   * phones are in the group, which have nothing to commit and stay queued.
   */
  async function commitRemovals(id: string, file: ConversationFile, gid: Uint8Array, changes: PendingChange[]): Promise<string[] | null> {
    const members = await membersNow(gid);
    const gone: Uint8Array[] = [];
    const removed: string[] = [];
    const nothing: string[] = [];
    for (const change of changes) {
      if (change.change !== "remove") continue;
      const inIt = members.filter((m) => (change.deviceId ? m.deviceId === change.deviceId : m.profileId === change.profileId));
      // A phone can't take itself out: that waits for another member's.
      const theirs = inIt.filter((m) => m.deviceId !== device.deviceId);
      for (const m of theirs) gone.push(identityOf(m.profileId, m.deviceId));
      if (theirs.length > 0) removed.push(change.id);
      else if (inIt.length === 0) nothing.push(change.id);
    }
    if (gone.length === 0) return nothing;
    const staged = await mls.removeMembers(handle, gid, gone);
    const stored = await sendCommit(id, file, gid, { commit: staged.commit, welcome: null }, [], removed);
    return stored.ok ? nothing : null;
  }

  /**
   * Leaves the group ready to send in, as far as this phone can: settles a
   * commit left staged, makes the first commit when `first`, and commits what
   * the server queued. Only ever after a catch-up that reached the server.
   */
  async function settle(id: string, file: ConversationFile, first: boolean): Promise<void> {
    try {
      if (file.group.staged) {
        const gid = group(file);
        const request = file.group.unanswered;
        const commit = request ? fromBytea(request.commit) : null;
        if (gid && request && commit) {
          // The catch-up before this found neither it nor a commit that beat it, yet a send
          // whose answer was lost can still be stored. The server takes one commit for an
          // epoch, so the same bytes go again: stored once, or refused for the one that won.
          const stored = await server.commit(
            id,
            device.deviceId,
            request.epoch,
            commit,
            request.welcomeDeviceIds,
            fromBytea(request.welcome),
            request.settles,
          );
          await settleCommit(id, file, gid, commit, stored, true);
          if (file.group.staged) return;
        } else {
          // Never handed to the server.
          await dropStaged(file);
          if (file.group.epoch === 0) file.group = { ...NO_GROUP };
          await save(id, file);
        }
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

  /** `handing` runs once the ciphertext is made, just before it goes to the server. */
  async function encryptAndStore(
    id: string,
    file: ConversationFile,
    body: Body,
    rowId: string | null,
    handing?: () => Promise<void>,
  ): Promise<Stored> {
    const gid = group(file);
    if (!gid || !canSend(file)) return { ok: false, why: "epoch" };
    let ciphertext: Uint8Array;
    try {
      ciphertext = await mls.encrypt(handle, gid, encodeBody(body));
    } catch (error) {
      warn("Message not encrypted", error, "encrypt", id);
      return { ok: false, why: mlsCode(error) === "storage" ? "failed" : "epoch" };
    }
    await handing?.();
    // Signed out meanwhile: the marker that says it may have reached the server was never written.
    if (closed) return { ok: false, why: "failed" };
    return server.send(id, device.deviceId, file.group.epoch, ciphertext, rowId, notifies(body));
  }

  /** Catches up and settles. False when the server couldn't be reached, and then nothing was settled. */
  async function ready(id: string, file: ConversationFile, first: boolean): Promise<boolean> {
    if (!(await catchUp(id, file))) return false;
    await settleRemovals(id, file).catch((error) => warn("Removal not settled", error, "removals", id));
    // The server takes no commit in a closed chat, so nobody more is let in or taken out.
    if (!isClosed(file, deps.now())) await settle(id, file, first);
    return true;
  }

  async function sendName(id: string, file: ConversationFile): Promise<void> {
    if (!file.nameToSend) return;
    const name = file.nameToSend;
    const stored = await encryptAndStore(id, file, { k: "name", name }, null);
    if (stored.ok && file.nameToSend === name) file.nameToSend = null;
  }

  /** Stores the message's photos that aren't stored yet, saving each as it lands. */
  async function uploadPhotos(id: string, file: ConversationFile, message: StoredMessage): Promise<boolean> {
    for (const photo of message.photos ?? []) {
      if (photo.uploaded) continue;
      if (!deps.photos || !(await withinTime(deps.photos.upload(id, photo).catch(() => false), PHOTO_UPLOAD_TIMEOUT_MS))) return false;
      photo.uploaded = true;
      await save(id, file);
    }
    return true;
  }

  /** Sends what the viewer wrote and the server doesn't have, oldest first. */
  async function flush(id: string, file: ConversationFile): Promise<void> {
    if (unsent(file).length === 0 && !file.nameToSend) return;
    const left = () => JSON.stringify([unsent(file).map((m) => [m.id, m.status, m.unconfirmed]), file.nameToSend]);
    const before = left();
    const fail = () => {
      for (const m of unsent(file)) setStatus(file, m.id, "failed");
    };
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (isClosed(file, deps.now()) || (!canSend(file) && !(await ready(id, file, true)))) {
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
        let handed = false;
        const handing = async () => {
          handed = true;
          if (m.unconfirmed) return;
          m.unconfirmed = true;
          try {
            await save(id, file);
          } catch (error) {
            delete m.unconfirmed;
            throw error;
          }
        };
        // A photo that didn't upload holds the message, and those after it, as Not sent.
        let uploaded = false;
        try {
          uploaded = await uploadPhotos(id, file, m);
        } catch (error) {
          warn("Photo not saved", error, "send", id);
        }
        if (!uploaded) {
          fail();
          break;
        }
        let stored: Stored;
        try {
          stored = await encryptAndStore(id, file, textBody(m), m.id, handing);
        } catch (error) {
          warn("Message not sent", error, "send", id);
          fail();
          break;
        }
        if (stored.ok) {
          markSent(file, m.id, stored.seq, null);
          continue;
        }
        // Answered: the server stored nothing of it. A failure before the send answers nothing of an earlier one.
        if (handed && stored.why !== "failed") delete m.unconfirmed;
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
    // Reading the list tries unsent messages again, and a change reads the list again, so a try that
    // got nowhere must not count as a change: the two would never stop, and hold the backup off for good.
    if (left() === before) return;
    await save(id, file);
    deps.onChange(id);
  }

  /** Sends one body and applies it here once the server has it. */
  async function post(id: string, file: ConversationFile, body: Body): Promise<boolean> {
    const rowId = deps.newId();
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (isClosed(file, deps.now())) return false;
      if (!canSend(file) && !((await ready(id, file, true)) && canSend(file))) return false;
      let handed = false;
      // Kept by its row id until answered, so a catch-up that finds it stored applies it here.
      const handing = async () => {
        handed = true;
        if (file.posted[rowId]) return;
        file.posted[rowId] = body;
        await save(id, file);
      };
      const stored = await encryptAndStore(id, file, body, rowId, handing);
      if (stored.ok) {
        delete file.posted[rowId];
        applyBody(file, { id: rowId, sender: profileId, at: deps.now().toISOString(), seq: stored.seq }, body);
        await save(id, file);
        // The viewer's removal of someone else's message is confirmed like anyone's before it shows here.
        await settleRemovals(id, file).catch((error) => warn("Removal not settled", error, "removals", id));
        deps.onChange(id);
        return true;
      }
      if (handed && stored.why !== "failed") {
        delete file.posted[rowId];
        await save(id, file);
      }
      if (stored.why !== "epoch" || !(await ready(id, file, false))) return false;
    }
    return false;
  }

  return {
    /** The conversation's file, read from the phone the first time. */
    file: (id: string, kind: Kind) =>
      queued(id, () => {
        // Asked for only once the server's list names the conversation, so the person can read it again.
        forgotten.delete(id);
        return load(id, kind);
      }),

    /** Whether the conversation was deleted from this phone and the list hasn't named it since. */
    gone: (id: string) => forgotten.has(id),

    /** Catches up, commits what is waiting, and sends what is waiting. */
    sync: (id: string, kind: Kind) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const reached = await ready(id, file, unsent(file).length > 0 || file.nameToSend !== null);
        if (reached) await flush(id, file);
        return reached;
      }),

    /** Shows the viewer's message at once and sends it. */
    send: (id: string, kind: Kind, text: string, mentions: string[], extras: Extras = {}) => {
      if (forgotten.has(id)) return Promise.resolve();
      const show = (file: ConversationFile) => {
        // Behind a message that didn't send, it waits for the retry, so the two arrive in order.
        const held = file.messages.some((m) => m.seq === null && m.status === "failed");
        const messageId = deps.newId();
        addOwn(file, messageId, profileId, text, mentions, deps.now().toISOString(), extras);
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
     * False, to be tried again, while it can't be told which.
     */
    change: (
      id: string,
      kind: Kind,
      messageId: string,
      local: (message: StoredMessage, file: ConversationFile) => void,
      body: Body,
    ) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const message = file.messages.find((m) => m.id === messageId && m.sender === profileId && !m.deleted && !m.removedByChurch);
        if (!message) return false;
        // A send whose answer was lost may be stored: the server hands this phone's rows
        // back by id, so a catch-up tells. Changed here only once that is known.
        if (message.seq === null && message.unconfirmed && (!(await catchUp(id, file)) || message.seq === null)) return false;
        if (message.seq !== null) return post(id, file, body);
        local(message, file);
        await save(id, file);
        deps.onChange(id);
        return true;
      }),

    /**
     * Marks the conversation read here and tells the others once, encrypted: the other person in a
     * direct message, everyone in a shared chat. A chat people made shows no Seen, so sends none.
     */
    markRead: (id: string, kind: Kind) =>
      queued(id, async () => {
        const file = await load(id, kind);
        const { changed, newestOther } = markAllRead(file, profileId);
        if (changed) {
          await save(id, file);
          deps.onChange(id);
        }
        if (kind === "chat" || !newestOther || newestOther === file.seenSent || !canSend(file) || isClosed(file, deps.now())) return;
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
      if (!file || !canSend(file) || isClosed(file, deps.now()) || now - (typingSent.get(id) ?? 0) < TYPING_EVERY_MS) return;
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

    /** Hides the messages the server lists as removed by a church admin. */
    removed: (id: string, kind: Kind, messageIds: string[]) =>
      queued(id, async () => {
        const file = await load(id, kind);
        // A removal whose save failed is known in memory only: write it before trusting the list.
        const pending = unsaved.has(id);
        if (!pending && knowsRemovals(file, messageIds)) return;
        const changed = applyRemovals(file, messageIds);
        await save(id, file);
        if (changed || pending) deps.onChange(id);
      }),

    /**
     * What the server's list says of the conversation: its epoch, for a phone that has read none of
     * its rows, the group or team whose chat it is, and when an event's chat closes and where the
     * person's stay in it began.
     */
    noteEpoch: (id: string, epoch: number, of: string | null = null, event: Pick<ChatEvent, "closesAt" | "since"> | null = null) => {
      const file = cache.get(id);
      if (!file) return;
      if (epoch > file.serverEpoch) file.serverEpoch = epoch;
      if (of && isShared(file.kind)) file.of = of;
      if (!event || file.kind !== "event") return;
      const before = { closesAt: file.closesAt, since: file.since };
      file.closesAt = event.closesAt;
      const dropped = startFrom(file, event.since);
      if (!dropped && file.closesAt === before.closesAt && file.since === before.since) return;
      void queued(id, () => save(id, file)).catch((error) => warn("Event chat not saved", error, "since", id));
      deps.onChange(id);
    },

    /** Stops every later file write and waits out the ones already started. */
    close: async () => {
      closed = true;
      await Promise.allSettled([...writing]);
    },

    /** Deletes the conversation's messages from this phone. */
    forget: (id: string) =>
      queued(id, async () => {
        forgotten.add(id);
        const held = cache.get(id);
        const groupId = (held ?? (await files.conversation(id)))?.group.groupId ?? null;
        typing.delete(id);
        rechecking.delete(id);
        deps.photos?.forget(id);
        // Emptied in place and kept: a conversation still open on screen holds this same file, shows
        // nothing of it from here on, and fills again if the list names the conversation again.
        if (held) Object.assign(held, emptyConversation(held.kind, deps.now().toISOString()));
        try {
          await files.removeConversation(id);
        } finally {
          // Also after a failed removal, which leaves no file for a later pass to find and try again.
          if (groupId) keep(id, groupId);
          await forgetKept(id);
        }
      }),
  };
}
