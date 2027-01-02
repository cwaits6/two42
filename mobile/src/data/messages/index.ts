import { ReadError, type WriteResult } from "@/data/backend";
import type { Viewer } from "@/data/types";
import { logError, logWarn } from "@/log";
import type { MessageShare, SharedConversation } from "@/push/messageShare";
import { createStore } from "@/shared/store";

import type { NativeLock } from "../../../modules/two42-lock";

import {
  backupKeyIdName,
  backupKeyName,
  backupPlaintext,
  backupPrompt,
  heldKeyIdBytes,
  parseHeldKeyId,
  keyBytes,
  mergeConversation,
  newMessagesKey,
  readKey,
  restoredConversations,
  type BackupRecord,
  type HeldKeyId,
  type SealedKey,
} from "./backup";
import { NAME_MAX, PHOTOS_MAX, TEXT_MAX, type Body } from "./content";
import { mlsCode, openOrCreateDevice, storeKeyName, type Mls, type OpenDevice } from "./device";
import { createEngine, type Engine } from "./engine";
import { messagesExport } from "./export";
import { createMessageFiles, type Folder, type MessageFiles } from "./files";
import { toBytea } from "./identity";
import { createPhotos, type PhotoDeps, type Photos } from "./photos";
import { createKeeper, type SavedSession } from "./lock";
import { openKey, sealKey, type Passkeys, type PasskeySecret } from "./passkey";
import { MESSAGES_ROUTE, type Listed, type MessagesServer, type Scope, type StoredBackup } from "./server";
import type { SignInAnswer } from "./signInState";
import {
  firstUnreadId,
  isClosed,
  newest,
  reactorsOf,
  removeUnsent,
  seenBy,
  seenId,
  toChatMessage,
  unreadCount,
  unsent,
  type ConversationFile,
  type StoredPhoto,
} from "./store";
import {
  DELETED_MEMBER,
  REMOVED_BY_CHURCH,
  deletedLine,
  NAME_UNAVAILABLE,
  SOMEONE,
  isShared,
  type BackupMade,
  type BackupStatus,
  type ChatPerson,
  type ConversationKind,
  type ConversationRow,
  type ConversationView,
  type HeldKey,
  type MessagesBackend,
  type OpenConversation,
  type Restored,
  type TurnedOff,
} from "./types";

/** Messages shown when a conversation opens, and added by each page of older ones. */
export const WINDOW = 50;
/** How long opening a conversation waits for rows the phone hasn't read; after it, they arrive as they open. */
const OPEN_CATCH_UP_MS = 3000;
/** How often an open shared chat reads again whether the viewer may remove others' messages. */
const ROLE_REREAD_MS = 30_000;
/** The cause of a read that found the conversation is no longer the viewer's, in the shape ReadError counts as refused. */
const GONE = { code: "no_rows" };

/** Conversations caught up at once when the app comes back: each one's steps still run one after another. */
export const SYNC_AT_ONCE = 4;

/** Names read again in one request, whose address holds every id. */
const NAMES_AT_ONCE = 100;

const NOT_SAVED = "Couldn’t save. Check your connection and try again.";
const NOT_AVAILABLE = "Messages isn’t available on this phone yet.";
const LOCKED = "Your messages are locked on this phone.";
const NOT_SET_UP = "Couldn’t set up Messages. Check your connection and try again.";
const NOT_EXPORTED = "Couldn’t export your messages. Check your connection and try again.";
const NOT_BACKED_UP = "Couldn’t back up your messages. Try again.";
const NOT_TURNED_ON = "Couldn’t turn on backup. Check your connection and try again.";
const NO_NEW_KEY = "Couldn’t make a new key. Check your connection and try again.";
const NOT_TURNED_OFF = "Couldn’t turn off backup. Check your connection and try again.";
const NOT_RESTORED = "Couldn’t restore your messages. Check your connection and try again.";
const CHANGED_ELSEWHERE = "Your backup changed on another phone. Try again.";
const NOTHING_TO_RESTORE = "There’s no backup of your messages to restore.";

/** A backup is sealed and stored this long after the last change, so a burst of messages makes one upload. */
export const BACKUP_AFTER_MS = 30_000;
const no = (message: string) => ({ ok: false as const, message });
const failed = (message: string) => ({ ok: false as const, why: "failed" as const, message });

/** Whether the app is in front, and a word when that changes. */
export type Foreground = { active(): boolean; listen(onChange: (active: boolean) => void): () => void };

export type MessagesDeps = {
  server: MessagesServer;
  /** Null where the encryption module or the messages folder isn't built in. */
  mls: Mls | null;
  folder: Folder | null;
  /** Null where photos can't be sent or opened; messages with photos then show without them. */
  photos?: PhotoDeps | null;
  /** Null where no passkey can be made or used; a key then does it alone. Never left out: the app would then offer nobody a passkey. */
  passkeys: Passkeys | null;
  foreground: Foreground;
  newId: () => string;
  now?: () => Date;
  later?: (run: () => void, ms: number) => () => void;
  /** Hands the notification service extension what it opens pushes with; null in a build without it. */
  share?: MessageShare | null;
  /** Takes the notifications already showing off the phone, once nobody or someone else is signed in. */
  dismissNotifications: () => Promise<void>;
  /** Null where the lock isn't built in; Messages then doesn't open, since signing out couldn't lock it. */
  lock: NativeLock | null;
  /** The sign-in saved on this phone, read again each time. */
  saved: () => Promise<SavedSession>;
  signInState: (profileId: string, sessionId: string | null) => Promise<SignInAnswer>;
  /** The server the phone talks to; an answer from another one deletes nothing. */
  url: string;
};

type Session = { profileId: string; orgId: string; device: OpenDevice; files: MessageFiles; engine: Engine; photos: Photos | null;
  /** Each conversation's sends in order, kept across reopening it. */
  sending: Map<string, Promise<void>>;
  /**
   * The backup upload waiting to run, and the one running, so two never overlap. `failed` until one is stored again.
   * `unsaved` is the record of a key the server already holds that the phone couldn't write yet: an upload under
   * the old record's `keyId` would read as replaced and delete the new key.
   * `answered` is the id the server said it stored, in case the phone couldn't note that beside the key.
   * `seen` is the id of the last key the person was shown.
   * `making` settles when the new key being made is stored or put back.
   */
  backup: {
    cancel: (() => void) | null;
    running: Promise<unknown>;
    stop: () => void;
    failed: boolean;
    unsaved: BackupRecord | null;
    answered: string | null;
    seen: string | null;
    making: Promise<unknown>;
  };
};

/** A conversation's people as last read, with the list row's numbers then: unchanged numbers, unchanged people. */
type People = { ids: string[]; lastSeq: number; epoch: number };

/** A stored backup, and the id of the passkey that opened it. */
type OpenedBackup = StoredBackup & { by: string };

/** Runs `run` on every item, at most `limit` at a time; one that fails doesn't stop the rest. */
async function eachAtMost<T>(items: T[], limit: number, run: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await run(item).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function gone(id: string): ChatPerson {
  return { id, name: DELETED_MEMBER, firstName: DELETED_MEMBER, photo: null, deleted: true };
}

function unnamed(id: string): ChatPerson {
  return { id, name: NAME_UNAVAILABLE, firstName: NAME_UNAVAILABLE, photo: null, deleted: false };
}

/** The group, team or event whose chat a listed conversation is. */
const ofListed = (row: Listed) => (row.kind === "group" ? row.groupId : row.kind === "team" ? row.teamId : (row.event?.id ?? null));

/**
 * A conversation's title: the other person, the chat's name, or its people's first names.
 * `named` is a group's name, "<team> · <group>" or "<event> · <group>", for their chats.
 */
export function titleOf(kind: ConversationKind, name: string | null, people: ChatPerson[], named: string | null = null): string {
  if (kind === "group") return named ?? "Group chat";
  if (kind === "team") return named ?? "Team chat";
  if (kind === "event") return named ?? "Event chat";
  if (kind === "direct") return people[0]?.name ?? DELETED_MEMBER;
  return name ?? (people.map((p) => p.firstName).join(", ") || "Chat");
}

/** The newest message as the list's one line. */
export function previewOf(file: ConversationFile, selfId: string): string | null {
  const last = newest(file);
  if (!last) return null;
  if (last.removedByChurch) return REMOVED_BY_CHURCH;
  if (last.deleted) return deletedLine(last.removedBy);
  const count = last.photos?.length ?? 0;
  const text = last.text || (count === 1 ? "Photo" : `${count} photos`);
  return last.sender === selfId ? `You: ${text}` : text;
}

/**
 * Who has to let this phone in, when it is listed in a conversation someone
 * else started and holds no keys for it.
 */
function notJoinedFor(file: ConversationFile, listed: Listed, selfId: string, people: ChatPerson[], now: Date): string | null {
  // Nobody can be let into a closed chat, so there is nobody to wait for.
  if (isClosed(file, now)) return null;
  if (file.group.groupId || file.messages.length > 0 || listed.createdBy === selfId) return null;
  // Nobody started a shared chat: until its first commit anyone's phone can, and after it any member's lets this one in.
  if (isShared(listed.kind)) return Math.max(listed.epoch, file.serverEpoch) > 0 ? SOMEONE : null;
  return (people.find((p) => p.id === listed.createdBy) ?? people[0])?.firstName ?? null;
}

export function createMessages(deps: MessagesDeps): MessagesBackend {
  const { server, mls, folder } = deps;
  const now = deps.now ?? (() => new Date());
  const later =
    deps.later ??
    ((run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });

  let session: Session | null = null;
  // The setup still running, and whose it is: a session is only ever handed to its own person.
  let opening: { profileId: string; promise: Promise<Session | null> } | null = null;
  // A restore writing a person's files while no session is open for them.
  const restoring = new Map<string, Promise<void>>();
  // Settled once `seen` is set: a person may leave the key page before the keychain has answered.
  let noting: Promise<void> = Promise.resolve();
  const watchers = new Set<() => void>();
  const open = new Map<string, Set<() => void>>();
  const names = new Map<string, ChatPerson>();
  /** Which name refresh each held name came from, so a slow older one can't put a name back. */
  const namedBy = new Map<string, number>();
  let nameRefreshes = 0;
  const peopleOf = new Map<string, People>();
  const listed = new Map<string, Listed>();
  // A group's name, "<team> · <group>" or "<event> · <group>", by conversation.
  const titles = new Map<string, string>();
  let stopLive: (() => void) | null = null;
  /** The conversations whose pushes the extension can name. */
  let pushable = new Set<string>();

  // `close` and `opening` are only asked for once Messages is in use.
  const keeper =
    mls && folder && deps.lock
      ? createKeeper({
          native: deps.lock,
          mls,
          folder,
          server,
          share: deps.share ?? null,
          dismissNotifications: deps.dismissNotifications,
          saved: deps.saved,
          signInState: deps.signInState,
          url: deps.url,
          now,
          close,
          opening: (profileId) => (opening?.profileId === profileId ? opening.promise : null),
        })
      : null;

  function changed(conversationId: string): void {
    for (const listener of open.get(conversationId) ?? []) listener();
    for (const watcher of watchers) watcher();
  }

  /** Ends the session on this phone without deleting anything. */
  async function closeSession(): Promise<void> {
    const s = session;
    if (!s) return;
    session = null;
    stopLive?.();
    stopLive = null;
    names.clear();
    namedBy.clear();
    peopleOf.clear();
    listed.clear();
    titles.clear();
    pushable = new Set();
    s.photos?.close();
    s.backup.cancel?.();
    s.backup.stop();
    await s.engine.close();
    await mls?.closeDevice(s.device.handle).catch(() => undefined);
  }

  async function setUp(viewer: Viewer): Promise<Session | null> {
    for (;;) {
      if (session?.profileId === viewer.userId) return session;
      if (!keeper) return null;
      const running = opening;
      if (running && running.profileId !== viewer.userId) {
        // Another person's setup finishes first; this person's starts after it.
        await running.promise.catch(() => null);
        continue;
      }
      const s = await (running ?? start(viewer)).promise;
      return s?.profileId === viewer.userId ? s : null;
    }
  }

  function start(viewer: Viewer): { profileId: string; promise: Promise<Session | null> } {
    const promise = openSession(viewer).finally(() => {
      if (opening?.promise === promise) opening = null;
    });
    opening = { profileId: viewer.userId, promise };
    return opening;
  }

  async function openSession(viewer: Viewer): Promise<Session | null> {
    if (!mls || !folder || !keeper) return null;
    // First, before anything is waited for: messages being locked or deleted wait only for a setup that began before them.
    if (!(await keeper.enter(viewer.userId))) return null;
    // An engine opened mid-restore could save its copy of a conversation over the restored one.
    await restoring.get(viewer.userId);
    // Another person's session ends here; what it kept is locked or deleted once their sign-in ended.
    if (session && session.profileId !== viewer.userId) await closeSession();
    const saved = createMessageFiles(folder, viewer.userId);
    // Every saved change of a conversation keeps the backup current.
    let saveDone = () => {};
    const files: MessageFiles = {
      ...saved,
      async saveConversation(id, file) {
        await saved.saveConversation(id, file);
        saveDone();
      },
      async removeConversation(id) {
        await saved.removeConversation(id);
        saveDone();
      },
    };
    const device = await openOrCreateDevice(viewer.userId, { mls, files, server, newId: deps.newId });
    if (!device) return null;
    await keeper.opened(viewer.userId, device.deviceId);
    if (deps.share) {
      const key = await mls.loadState(storeKeyName(viewer.userId)).catch(() => null);
      if (key) await deps.share.open(viewer.userId, key);
    }
    const photos = deps.photos ? createPhotos(deps.photos, folder, { profileId: viewer.userId, orgId: viewer.orgId }, deps.newId) : null;
    const engine = createEngine({
      photos: photos ? { upload: photos.upload, drop: photos.drop, forget: photos.forget, removeStored: photos.removeStored } : undefined,
      profileId: viewer.userId,
      orgId: viewer.orgId,
      mls,
      files,
      server,
      device,
      now,
      newId: deps.newId,
      later,
      onChange: changed,
    });
    const s: Session = {
      profileId: viewer.userId,
      orgId: viewer.orgId,
      device,
      files,
      engine,
      photos,
      sending: new Map(),
      backup: { cancel: null, running: Promise.resolve(), stop: () => {}, failed: false, unsaved: null, answered: null, seen: null, making: Promise.resolve() },
    };
    saveDone = () => scheduleBackup(s);
    // Leaving the app stores a backup that was waiting, since the phone may not run it later;
    // one that failed is tried again on the way out and on the way back in.
    s.backup.stop = deps.foreground.listen((active) => {
      if (active) {
        if (s.backup.failed) scheduleBackup(s);
        return;
      }
      if (!s.backup.cancel && !s.backup.failed) return;
      s.backup.cancel?.();
      s.backup.cancel = null;
      void storeBackup(s);
    });
    // A backup whose answer never came before the last restart: nothing else would store it in a quiet account.
    s.backup.failed = unconfirmed(s, await heldKeyId(s, mls));
    session = s;
    if (s.backup.failed) scheduleBackup(s);
    live();
    return session;
  }

  function scheduleBackup(s: Session): void {
    if (session !== s) return;
    s.backup.cancel?.();
    s.backup.cancel = later(() => {
      s.backup.cancel = null;
      void storeBackup(s);
    }, BACKUP_AFTER_MS);
  }

  /** The backup record, after writing one that a new key left unsaved. */
  async function backupRecordOf(s: Session): Promise<BackupRecord> {
    const unsaved = s.backup.unsaved;
    if (unsaved) {
      await s.files.saveBackupRecord(unsaved);
      if (s.backup.unsaved === unsaved) s.backup.unsaved = null;
    }
    return s.files.backupRecord();
  }

  /**
   * Fetches the backup, opens it with `key` and writes what it holds over this phone's copy, closing
   * the session. `expected` is the backup a passkey gave the key for, and that passkey's id.
   */
  async function restoreFrom(s: Session, m: Mls, viewer: Viewer, key: string, expected: OpenedBackup | null): Promise<Restored> {
    if (session !== s) return failed(NOT_RESTORED);
    const fetched = await server.fetchBackup();
    if (fetched === null) return failed(NOT_RESTORED);
    if (fetched === "none") return failed(NOTHING_TO_RESTORE);
    if ("waitUntil" in fetched) return { ok: false, why: "wait", until: fetched.waitUntil };
    if (expected && fetched.keyId !== expected.keyId) return failed(CHANGED_ELSEWHERE);
    let plaintext: Uint8Array;
    try {
      plaintext = await m.backupOpen(keyBytes(key), fetched.sealed);
    } catch (error) {
      if (mlsCode(error) === "wrong_key") return { ok: false, why: "wrong_key" };
      logWarn("Backup would not open", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "restore" });
      return failed(NOT_RESTORED);
    }
    const conversations = restoredConversations(plaintext, now().toISOString());
    if (!conversations) return failed(NOT_RESTORED);
    // After a key, passkeys that can't be read count as none.
    const row = expected ?? (await server.storedBackup(s.orgId, s.profileId).catch(() => null));
    // Only the passkey that just opened it is known to be good.
    const passkeys =
      row && row !== "none" && row.keyId === fetched.keyId ? row.passkeys.map((one) => (one.id === expected?.by ? one : { ...one, unproven: true })) : [];
    // Signed out, or another person's Messages opened, while the backup was fetched and opened.
    if (session !== s || keeper?.leaving(viewer.userId)) return failed(NOT_RESTORED);
    const files = s.files;
    const writing = (async () => {
      // Closed first, so no engine holds a copy of a file while it is written.
      await closeSession();
      for (const { id, file } of conversations) {
        const local = await files.conversation(id);
        await files.saveConversation(id, local ? mergeConversation(local, file) : file);
      }
      await m.saveState(backupKeyName(viewer.userId), keyBytes(key));
      const held: HeldKeyId = { keyId: fetched.keyId, confirmed: true, passkeys };
      await m.saveState(backupKeyIdName(viewer.userId), heldKeyIdBytes(held));
      const record = await files.backupRecord();
      await files.saveBackupRecord({
        on: true,
        offeredAt: record.offeredAt ?? now().toISOString(),
        remindedAt: record.remindedAt,
        decided: true,
        keyId: fetched.keyId,
        fresh: false,
        notNowOnHome: record.notNowOnHome,
      });
    })();
    const tracked = writing.catch(() => undefined);
    restoring.set(viewer.userId, tracked);
    try {
      await writing;
    } catch (error) {
      logWarn("Backup not restored", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "restore" });
      return failed(NOT_RESTORED);
    } finally {
      if (restoring.get(viewer.userId) === tracked) restoring.delete(viewer.userId);
    }
    return { ok: true };
  }

  async function restoreWith(s: Session, m: Mls, viewer: Viewer, key: string, expected: OpenedBackup | null): Promise<Restored> {
    // In turn with uploads and new keys, so none can replace the backup between its fetch and the key kept here.
    const restored = await queued(s, failed(NOT_RESTORED), () => restoreFrom(s, m, viewer, key, expected));
    if (!restored.ok) return restored;
    // Another person's Messages that opened meanwhile stays open; this person's opens when next used.
    if (!session && !keeper?.leaving(viewer.userId)) await setUp(viewer);
    for (const watcher of watchers) watcher();
    return { ok: true };
  }

  /** Runs `step` after any backup work already waiting, so two never overlap. */
  function queued<T>(s: Session, failed: T, step: () => Promise<T>): Promise<T> {
    const run = s.backup.running.then(step);
    s.backup.running = run.catch(() => failed);
    return run;
  }

  /** Every conversation this phone holds, sealed with `key`. */
  async function sealAll(s: Session, m: Mls, key: Uint8Array): Promise<Uint8Array> {
    const conversations = [];
    for (const id of await s.files.conversationIds()) {
      const file = await s.files.conversation(id);
      if (file) conversations.push({ id, file });
    }
    return m.backupSeal(key, backupPlaintext(conversations));
  }

  /**
   * Seals every conversation this phone holds with the key it keeps, and
   * stores it in place of the last backup while that one is sealed with the
   * same key. Nothing happens while backup is off or the key isn't here: a
   * phone that hasn't restored never writes over the backup it could restore.
   */
  function storeBackup(s: Session): Promise<boolean> {
    return queued(s, false, async () => {
      if (!mls || session !== s) return false;
      try {
        const record = await backupRecordOf(s);
        s.backup.failed = false;
        // The id kept beside the key outlives a record write that failed or a restart before it.
        const held = parseHeldKeyId(await mls.loadState(backupKeyIdName(s.profileId)));
        const keyId = held?.keyId ?? record.keyId;
        if (!(record.on || held) || !keyId) return false;
        const key = await mls.loadState(backupKeyName(s.profileId));
        if (!key) return false;
        const sealed = await sealAll(s, mls, key);
        if (session !== s) return false;
        if (held && unconfirmed(s, held)) {
          // The answer to this key's first backup never came, so it is stored again: over what it was to replace, never over a later one.
          const replaced = await server.replaceBackup(s.orgId, s.profileId, keyId, sealed, held.passkeys ?? [], held.replaces ?? []);
          if (replaced === "changed") await stopHere(s, mls);
          s.backup.failed = replaced === "refused" || replaced === "unknown";
          if (replaced === "unknown") scheduleBackup(s);
          if (replaced !== "saved") return false;
          s.backup.answered = keyId;
          await mls.saveState(backupKeyIdName(s.profileId), heldKeyIdBytes(confirmed(held)));
        } else {
          const stored = await server.saveBackup(s.orgId, s.profileId, keyId, sealed);
          s.backup.failed = stored === "failed";
          if (stored === "replaced") await stopHere(s, mls);
          if (stored !== "saved") return false;
          if (held && !held.confirmed) await mls.saveState(backupKeyIdName(s.profileId), heldKeyIdBytes(confirmed(held)));
        }
        if (!record.on || record.keyId !== keyId) await s.files.saveBackupRecord({ ...record, on: true, decided: true, keyId, fresh: false });
        return true;
      } catch (error) {
        // The module's code only: nothing of the key or a message.
        s.backup.failed = true;
        logWarn("Backup not stored", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "backup" });
        return false;
      }
    });
  }

  /** Another phone made a new key or turned backup off. This one stops rather than bring the old key back. */
  async function stopHere(s: Session, m: Mls): Promise<void> {
    await s.files.saveBackupRecord({ ...(await backupRecordOf(s)), on: false, keyId: null });
    await forgetKey(s, m);
  }

  /** The id goes first: Settings reads it as backup being on, so it may never outlive the key. */
  async function forgetKey(s: Session, m: Mls): Promise<void> {
    await m.deleteState(backupKeyIdName(s.profileId));
    await m.deleteState(backupKeyName(s.profileId));
  }

  const confirmed = (held: HeldKeyId): HeldKeyId => ({ ...held, confirmed: true, replaces: undefined });

  /** Whether the server has yet to say it holds the backup this phone's key opens. */
  const unconfirmed = (s: Session | null, held: HeldKeyId | null) => !!held && !held.confirmed && s?.backup.answered !== held.keyId;

  const heldKeyId = async (s: Session, m: Mls) => parseHeldKeyId(await m.loadState(backupKeyIdName(s.profileId)).catch(() => null));

  /** Whether the key here opens the stored backup, or that backup is what this phone's own unanswered write takes the place of. */
  function isOurs(stored: StoredBackup | "none", held: HeldKeyId | null, record: BackupRecord | null, waiting: boolean): boolean {
    const keyId = held?.keyId ?? record?.keyId ?? null;
    if (keyId === null) return false;
    if (stored === "none") return waiting;
    return stored.keyId === keyId || (waiting && !!held?.replaces?.includes(stored.keyId));
  }

  /** The stored backup beside what this phone holds, null when it can't be read. */
  async function beside(s: Session, m: Mls) {
    const stored = await server.storedBackup(s.orgId, s.profileId).catch(() => null);
    if (stored === null) return null;
    const held = await heldKeyId(s, m);
    const record = await backupRecordOf(s).catch(() => null);
    const waiting = unconfirmed(s, held);
    return { stored, held, record, waiting, ours: isOurs(stored, held, record, waiting) };
  }

  /** `asked` names every passkey the person was asked to confirm: one added since stops the new key. */
  type Making = { what: "on"; replacing?: string } | { what: "new"; asked?: string[] };

  /** Why no backup may be made now, or null: it would take the place of one this phone can't open, or of its own. */
  function mayNot(now: Awaited<ReturnType<typeof beside>>, making: Making): Exclude<BackupMade, { ok: true }> | null {
    if (!now) return failed(making.what === "on" ? NOT_TURNED_ON : NO_NEW_KEY);
    // Backup is already on here, so a new key would only stop the one the person may have kept.
    if (now.ours && making.what === "on" && (now.held || now.record?.on)) return { ok: false, why: "already", stored: !now.waiting };
    if (now.ours) return null;
    if (making.what === "new") return { ok: false, why: "changed" };
    if (now.stored === "none") return null;
    const fresh = now.record?.fresh === true;
    if (fresh && making.replacing === now.stored.keyId) return null;
    return { ok: false, why: "stored", stored: { keyId: now.stored.keyId, opens: now.stored.passkeys.length > 0 ? "passkey" : "key", fresh } };
  }

  /**
   * Makes a new key and stores a backup sealed with it. The passkeys in `theirs` open it too. What is
   * stored is read again here, in turn with other backup work, and the write replaces only that.
   */
  async function seal(s: Session, m: Mls, theirs: PasskeySecret[], making: Making): Promise<BackupMade> {
    const waiting = s.backup.cancel !== null;
    s.backup.cancel?.();
    s.backup.cancel = null;
    const run = queued(s, failed(NOT_BACKED_UP), async (): Promise<BackupMade> => {
      if (session !== s) return failed(NOT_BACKED_UP);
      const name = backupKeyName(s.profileId);
      const idName = backupKeyIdName(s.profileId);
      let kept: Uint8Array | null = null;
      let keptId: Uint8Array | null = null;
      let swapped = false;
      let done: BackupMade | null = null;
      // Until the new backup is stored, the phone keeps what it had: its old key, and backup as it was.
      const restore = (state: string, bytes: Uint8Array | null) => (bytes ? m.saveState(state, bytes) : m.deleteState(state)).catch(() => undefined);
      const putBack = async () => {
        if (swapped) await Promise.all([restore(name, kept), restore(idName, keptId)]);
      };
      try {
        const found = await beside(s, m);
        const no = mayNot(found, making);
        if (no || !found) return no ?? failed(NOT_BACKED_UP);
        const replaces = [
          ...(found.stored === "none" ? [] : [found.stored.keyId]),
          ...(found.waiting && found.held ? [found.held.keyId, ...(found.held.replaces ?? [])] : []),
        ];
        // The person is shown this key, unless a passkey turned backup on.
        const unseen = making.what === "new" || theirs.length === 0;
        const key = newMessagesKey(await m.createStoreKey());
        const keyId = deps.newId();
        const before = await backupRecordOf(s);
        kept = await m.loadState(name);
        keptId = await m.loadState(idName);
        const sealed = await sealAll(s, m, keyBytes(key));
        const passkeys: SealedKey[] = [];
        for (const { id, secret } of theirs) passkeys.push({ id, sealed: await sealKey(m, secret, { profileId: s.profileId, keyId, key }) });
        // Kept with its id before the server has the backup it opens, so a stored backup always has its key here.
        swapped = true;
        await m.saveState(name, keyBytes(key));
        await m.saveState(idName, heldKeyIdBytes({ keyId, confirmed: false, passkeys, replaces, unseen }));
        const replaced = await server.replaceBackup(
          s.orgId,
          s.profileId,
          keyId,
          sealed,
          passkeys,
          replaces,
          making.what === "new" ? making.asked : undefined,
        );
        if (replaced === "refused" || replaced === "changed") {
          await putBack();
          return failed(replaced === "changed" ? CHANGED_ELSEWHERE : NOT_BACKED_UP);
        }
        // An answer that never came may still have stored it, so the phone keeps this key and the next upload stores it again.
        done = { ok: true, key, stored: replaced === "saved" };
        s.backup.unsaved = {
          on: true,
          offeredAt: before.offeredAt ?? now().toISOString(),
          remindedAt: before.remindedAt,
          decided: true,
          keyId,
          fresh: false,
          notNowOnHome: before.notNowOnHome,
        };
        if (replaced === "saved") {
          s.backup.answered = keyId;
          await m.saveState(idName, heldKeyIdBytes({ keyId, confirmed: true, passkeys, unseen }));
        } else s.backup.failed = true;
        await backupRecordOf(s);
        return done;
      } catch (error) {
        logWarn("Backup not turned on", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "backup_on" });
        // The server may already hold the backup only this key opens: the person gets it, and the phone keeps it.
        if (done) {
          s.backup.failed = true;
          await backupRecordOf(s).catch(() => undefined);
          return done;
        }
        await putBack();
        return failed(NOT_BACKED_UP);
      }
    });
    s.backup.making = run.catch(() => undefined);
    const made = await run;
    // Changes that were waiting for an upload still go into the backup that stays.
    if ((!made.ok && waiting) || (made.ok && s.backup.failed)) scheduleBackup(s);
    return made;
  }

  /** The key this phone holds, beside what the server has. */
  async function keyHere(s: Session, m: Mls): Promise<HeldKey> {
    const stored = await server.storedBackup(s.orgId, s.profileId).catch(() => null);
    const held = await heldKeyId(s, m);
    const keyId = held?.keyId ?? (await backupRecordOf(s).catch(() => null))?.keyId;
    // Another phone made a new key or turned backup off, so this key opens nothing. The upload finds the same and turns backup off here.
    if (stored !== null && keyId && !unconfirmed(s, held) && (stored === "none" || stored.keyId !== keyId)) {
      await storeBackup(s);
      return { ok: false, why: "changed" };
    }
    const key = await loadKey(s, m);
    return key ? { ok: true, key, stored: !unconfirmed(s, held) } : { ok: false, why: "unreadable" };
  }

  async function loadKey(s: Session, m: Mls): Promise<string | null> {
    const bytes = await m.loadState(backupKeyName(s.profileId)).catch(() => null);
    return bytes && readKey(new TextDecoder().decode(bytes));
  }

  /**
   * Puts back each sealed key this phone made or opened when the stored one differs or is gone, since the
   * passkey would then open nothing while Settings says backup is on. It leaves alone a copy it only
   * read at a restore, and one another phone added. A backup that is no longer
   * this phone's turns backup off here, as the next upload would.
   */
  async function checkStored(s: Session, m: Mls): Promise<void> {
    const ours = await queued(s, true, async () => {
      const now = await beside(s, m);
      if (!now?.held || now.waiting || session !== s) return true;
      if (!now.ours || now.stored === "none") return false;
      for (const { unproven, ...passkey } of now.held.passkeys ?? []) {
        const there = now.stored.passkeys.find((one) => one.id === passkey.id);
        if (unproven || (there && toBytea(there.sealed) === toBytea(passkey.sealed))) continue;
        logWarn("Stored passkey put back", { code: there ? "differs" : "missing" }, { route: MESSAGES_ROUTE, step: "check_passkey" });
        await server.savePasskey(s.orgId, s.profileId, now.held.keyId, passkey);
      }
      return true;
    });
    if (!ours) await storeBackup(s);
  }

  /** Opens the stored backup with a passkey's secret and restores it. */
  async function restoreBy(s: Session, m: Mls, viewer: Viewer, stored: StoredBackup, theirs: PasskeySecret): Promise<Restored> {
    const copy = stored.passkeys.find((one) => one.id === theirs.id);
    const key = copy && (await openKey(m, theirs.secret, copy.sealed, { profileId: s.profileId, keyId: stored.keyId }));
    if (!key) return { ok: false, why: "needs_key" };
    const restored = await restoreWith(s, m, viewer, key, { ...stored, by: theirs.id });
    // The person typed no key to call wrong.
    return !restored.ok && restored.why === "wrong_key" ? { ok: false, why: "needs_key" } : restored;
  }

  /** The one try after signing in with a passkey. What stops it is left to the restore page, which asks again. */
  async function restoreSignedIn(viewer: Viewer, m: Mls): Promise<void> {
    const theirs = deps.passkeys?.takeSignIn();
    if (!theirs || viewer.role === "pending" || !(await server.enabled(viewer.orgId))) return;
    // Read before Messages is set up here, so a person with nothing to restore gets no keys made for them.
    const stored = await server.storedBackup(viewer.orgId, viewer.userId);
    if (!stored || stored === "none" || !stored.passkeys.some((one) => one.id === theirs.id)) return;
    const s = await setUp(viewer);
    if (!s) return;
    const record = await backupRecordOf(s);
    // A key alone doesn't count: iOS keeps it when the app is deleted, and the messages went with the app.
    if (record.on || record.fresh) return;
    const restored = await restoreBy(s, m, viewer, stored, theirs);
    if (!restored.ok) logWarn("Backup not restored at sign-in", { code: restored.why }, { route: MESSAGES_ROUTE, step: "restore_signed_in" });
  }

  let signedInRestore: { profileId: string; promise: Promise<void> } | null = null;

  /** Joins the try already running, so Messages waits for it before it says what to show. */
  function restoreAfterSignIn(viewer: Viewer): Promise<void> {
    if (!mls || !folder) {
      deps.passkeys?.forgetSignIn();
      return Promise.resolve();
    }
    // The last person's can still be ending when the next one signs in, whose own must not be skipped for it.
    if (signedInRestore?.profileId === viewer.userId) return signedInRestore.promise;
    const promise = restoreSignedIn(viewer, mls)
      .catch((error) => {
        logWarn("Backup not restored at sign-in", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "restore_signed_in" });
      })
      .finally(() => {
        if (signedInRestore?.promise === promise) signedInRestore = null;
      });
    signedInRestore = { profileId: viewer.userId, promise };
    return promise;
  }

  async function need(viewer: Viewer, step: string): Promise<Session> {
    const s = await setUp(viewer);
    if (!s || s.profileId !== viewer.userId) {
      throw new ReadError(logError("Messages isn't set up on this phone", undefined, { route: MESSAGES_ROUTE, step }));
    }
    return s;
  }

  async function list(s: Session, step: string): Promise<Listed[]> {
    const rows = await server.list(s.orgId);
    if (!rows) throw new ReadError(logError("Conversations read failed", undefined, { route: MESSAGES_ROUTE, step }));
    // A read begun before another person's session opened belongs to nobody now.
    if (session !== s) throw new ReadError(logError("Messages session changed", undefined, { route: MESSAGES_ROUTE, step }));
    listed.clear();
    for (const row of rows) listed.set(row.id, row);
    await readTitles(s, rows);
    // Signed out while the titles were read: the rows are nobody's now.
    if (session !== s) throw new ReadError(logError("Messages session changed", undefined, { route: MESSAGES_ROUTE, step }));
    return rows;
  }

  /** Reads what each shared chat is called; one that can't be read keeps the title it had. */
  async function readTitles(s: Session, rows: Listed[]): Promise<void> {
    for (const row of rows) noteEvent(row);
    const groupIds = rows.flatMap((r) => (r.kind === "group" && r.groupId ? [r.groupId] : []));
    const teamIds = rows.flatMap((r) => (r.kind === "team" && r.teamId ? [r.teamId] : []));
    if (groupIds.length === 0 && teamIds.length === 0) return;
    const found = await server.titles(s.orgId, groupIds, teamIds);
    if (!found || session !== s) return;
    for (const row of rows) {
      if (row.kind === "group" && row.groupId) {
        const name = found.groups.get(row.groupId);
        if (name) titles.set(row.id, name);
      } else if (row.kind === "team" && row.teamId) {
        const team = found.teams.get(row.teamId);
        const group = team ? found.groups.get(team.groupId) : undefined;
        if (team) titles.set(row.id, group ? `${team.name} · ${group}` : team.name);
      }
    }
  }

  function noteEvent({ id, event }: Listed): void {
    if (event) titles.set(id, `${event.title} · ${event.group}`);
  }

  const titled = (row: Listed, file: ConversationFile, people: ChatPerson[]) => titleOf(row.kind, file.name, people, titles.get(row.id) ?? null);

  /**
   * A shared chat this phone holds and the list no longer names: deleted from the phone once the
   * person has no place in it. While they still have one the chat is only switched
   * off, and what was read stays for when it is back on. A failed read deletes nothing.
   */
  async function forgetLeft(s: Session, rows: Listed[]): Promise<void> {
    const here = new Set(rows.map((r) => r.id));
    const held = await s.files.conversationIds().catch(() => [] as string[]);
    for (const id of held) {
      if (here.has(id)) continue;
      const file = await s.files.conversation(id).catch(() => null);
      if (session !== s) return;
      if (!file || !isShared(file.kind) || !(file.of || file.kind === "event")) continue;
      const scope: Scope = { id, kind: file.kind, groupId: file.kind === "group" ? file.of : null, teamId: file.kind === "team" ? file.of : null };
      const member = await server.member(s.orgId, scope, s.profileId);
      if (session !== s) return;
      if (member !== false) continue;
      await s.engine.forget(id).catch((error) => {
        logError("Chat not deleted from the phone", error, { route: MESSAGES_ROUTE, step: "left_forget" });
      });
      listed.delete(id);
      titles.delete(id);
      changed(id);
    }
  }

  /**
   * Everyone in the conversation but the viewer; someone the directory no longer has is a deleted member.
   * Read again only once the list shows the conversation moved on. An export needs every person and
   * reads every name again, so a member deleted since their name was kept is written as deleted.
   */
  async function others(s: Session, conversationId: string, alsoNamed: string[] = [], reread = false, required = false): Promise<ChatPerson[]> {
    const row = listed.get(conversationId);
    const known = peopleOf.get(conversationId);
    let ids = !reread && known && row && known.lastSeq === row.lastSeq && known.epoch === row.epoch ? known.ids : null;
    if (!ids) {
      const read = await server.people(s.orgId, row ?? { id: conversationId, kind: "chat", groupId: null, teamId: null });
      if (read && row && session === s) peopleOf.set(conversationId, { ids: read, lastSeq: row.lastSeq, epoch: row.epoch });
      // The chat screens can show a conversation without its people; an export can't.
      if (!read && required) {
        throw new ReadError(logError("Conversation people read failed", undefined, { route: MESSAGES_ROUTE, step: "export" }));
      }
      ids = read ?? known?.ids ?? [];
    }
    const unknown = [...new Set([...ids, ...alsoNamed])].filter((id) => required || !names.has(id));
    if (unknown.length > 0) {
      const found = await server.profiles(s.orgId, unknown);
      // A failed read names nobody, so nobody is shown as deleted on the strength of it.
      if (found && session === s) for (const id of unknown) names.set(id, found.get(id) ?? gone(id));
      if (!found) return ids.filter((id) => id !== s.profileId).map((id) => names.get(id) ?? unnamed(id));
    }
    return ids.filter((id) => id !== s.profileId).map((id) => names.get(id) ?? gone(id));
  }

  /**
   * Reads names held from earlier in the session again: leaving a shared group takes a hidden person's
   * name away, and joining one gives it, with nothing in a conversation to say so. A read that fails keeps
   * the names held. Says whether any changed.
   */
  async function refreshNames(s: Session, ids: string[]): Promise<boolean> {
    let changed = false;
    const refresh = ++nameRefreshes;
    const read = async (some: string[]) => {
      const found = await server.profiles(s.orgId, some).catch(() => null);
      if (!found || session !== s) return;
      for (const id of some) {
        if ((namedBy.get(id) ?? 0) > refresh) continue;
        namedBy.set(id, refresh);
        const [was, now] = [names.get(id), found.get(id) ?? gone(id)];
        if (was && was.name === now.name && was.photo === now.photo && was.deleted === now.deleted) continue;
        names.set(id, now);
        changed = true;
      }
    };
    const batches = Array.from({ length: Math.ceil(ids.length / NAMES_AT_ONCE) }, (_, n) =>
      ids.slice(n * NAMES_AT_ONCE, (n + 1) * NAMES_AT_ONCE),
    );
    await Promise.all(batches.map(read));
    if (changed) for (const listeners of open.values()) for (const listener of listeners) listener();
    return changed;
  }

  /**
   * Catches up every conversation with something to do: rows this phone
   * hasn't read, messages it hasn't sent, a commit still staged, or changes
   * the server queued for a commit, such as another phone to let in.
   */
  async function catchUpAll(s: Session): Promise<void> {
    const rows = await server.list(s.orgId);
    if (!rows || session !== s) return;
    const due: Listed[] = [];
    const quiet: Listed[] = [];
    for (const row of rows) {
      const file = await s.engine.file(row.id, row.kind);
      // Another person's session may have opened meanwhile; their list is theirs alone.
      if (session !== s) return;
      listed.set(row.id, row);
      noteEvent(row);
      const wasClosed = isClosed(file, now());
      s.engine.noteEpoch(row.id, row.epoch, ofListed(row), row.event);
      // Moving the event moves the close, and nothing in the chat says so.
      if (isClosed(file, now()) !== wasClosed) changed(row.id);
      const busy =
        row.lastSeq > file.cursor ||
        unsent(file).length > 0 ||
        file.nameToSend !== null ||
        file.removals.length > 0 ||
        file.group.staged ||
        (file.group.groupId !== null && row.epoch !== file.group.epoch);
      if (busy) due.push(row);
      else if (file.group.groupId) quiet.push(row);
    }
    // A queued change moves neither number in the list; one read finds every conversation that has one.
    if (quiet.length > 0) {
      const queued = await server.pendingIn(s.orgId, quiet.map((r) => r.id));
      for (const row of quiet) if (!queued || queued.has(row.id)) due.push(row);
    }
    if (session !== s) return;
    // A removal moves neither number in the list either. A sync reads its own, so only the rest are asked for.
    const settled = rows.filter((row) => !due.includes(row));
    const removed = await server.removals(s.orgId, settled.map((r) => r.id));
    if (session !== s) return;
    for (const row of settled) {
      const ids = removed?.get(row.id);
      // One conversation's file failing to load or save leaves the rest to be hidden and synced.
      if (ids) await s.engine.removed(row.id, row.kind, ids).catch(() => undefined);
    }
    if (session !== s) return;
    await eachAtMost(due, SYNC_AT_ONCE, (row) => s.engine.sync(row.id, row.kind));
    if (session === s) await forgetLeft(s, rows).catch(() => undefined);
    if (session === s) await nameForPushes(s, rows).catch(() => undefined);
  }

  /** What a push from the conversation shows. It names its conversation and its sender for everything but a direct message. */
  const pushFrom = (row: Listed, file: ConversationFile, people: ChatPerson[]): SharedConversation[] =>
    file.group.groupId
      ? [{ id: row.id, kind: row.kind === "direct" ? "direct" : "chat", group: file.group.groupId, title: titled(row, file, people) }]
      : [];

  async function shareNames(s: Session, pushed: SharedConversation[]): Promise<void> {
    if (!deps.share || session !== s) return;
    pushable = new Set(pushed.map((p) => p.id));
    await deps.share.names(s.profileId, pushed, Object.fromEntries([...names].map(([id, p]) => [id, p.name])));
  }

  /** So a push shows its message on a phone whose Messages tab was never opened. */
  async function nameForPushes(s: Session, rows: Listed[]): Promise<void> {
    if (!deps.share) return;
    if (rows.some((row) => isShared(row.kind) && !titles.has(row.id))) await readTitles(s, rows);
    const pushed: SharedConversation[] = [];
    for (const row of rows) {
      const file = await s.engine.file(row.id, row.kind);
      if (session !== s) return;
      if (file.group.groupId) pushed.push(...pushFrom(row, file, await others(s, row.id)));
    }
    await shareNames(s, pushed);
  }

  /**
   * Opens Messages, setting this phone up first if it isn't, so messages and their notifications arrive
   * and membership changes the server queued are committed without the Messages tab ever being shown.
   */
  async function resume(viewer: Viewer, watcher: () => void): Promise<void> {
    if (!keeper) return;
    try {
      if (!(await server.enabled(viewer.orgId))) return;
      // Signed out, or the group left, while that was read.
      if (!watchers.has(watcher)) return;
      await setUp(viewer);
    } catch (error) {
      logError("Messages not opened at start", error, { route: MESSAGES_ROUTE, step: "resume" });
    }
  }

  function live(): void {
    stopLive?.();
    stopLive = null;
    const s = session;
    if (!s || watchers.size === 0) return;
    let stopTopic: (() => void) | null = null;
    const start = () => {
      stopTopic ??= server.subscribe(
        s.profileId,
        (conversationId) => {
          const known = listed.get(conversationId);
          // A conversation this phone hasn't heard of is one it was just added to.
          const caughtUp = known
            ? s.engine.sync(conversationId, known.kind).then(async () => {
                if (!deps.share || pushable.has(conversationId)) return;
                // The first sync of a new conversation is what lets this phone in.
                if ((await s.engine.file(conversationId, known.kind)).group.groupId) await nameForPushes(s, [...listed.values()]);
              })
            : catchUpAll(s);
          void caughtUp.catch(() => undefined);
        },
        // Nothing stored before the join is broadcast, so a join catches up again.
        () => void catchUpAll(s).catch(() => undefined),
      );
      void catchUpAll(s).catch(() => undefined);
      void refreshNames(s, [...names.keys()]).then((changed) => {
        if (changed) for (const watcher of watchers) watcher();
      });
    };
    const stop = () => {
      stopTopic?.();
      stopTopic = null;
    };
    if (deps.foreground.active()) start();
    const unlisten = deps.foreground.listen((active) => (active ? start() : stop()));
    stopLive = () => {
      unlisten();
      stop();
    };
  }

  function buildView(
    s: Session,
    row: Listed,
    file: ConversationFile,
    people: ChatPerson[],
    shown: number,
    canRemoveOthers: boolean,
  ): ConversationView {
    const nameOf = (id: string) => (id === s.profileId ? "You" : (names.get(id)?.name ?? DELETED_MEMBER));
    const closed = isClosed(file, now());
    const first = isShared(row.kind) ? "someone else" : (people[0]?.firstName ?? null);
    const waiting = file.messages.some((m) => m.status === "waiting");
    const current = new Set(people.map((p) => p.id));
    const former = [...new Set(file.messages.map((m) => m.sender))]
      .filter((id) => id !== s.profileId && !current.has(id))
      .map((id) => names.get(id) ?? gone(id));
    return {
      id: row.id,
      kind: row.kind,
      title: titled(row, file, people),
      name: row.kind === "chat" ? file.name : null,
      people,
      former,
      messages: file.messages.slice(-shown).map((m) => toChatMessage(m, s.profileId, nameOf)),
      hasOlder: file.messages.length > shown,
      firstUnreadId: firstUnreadId(file, s.profileId),
      joinedLate: file.joinedLate && file.group.groupId !== null,
      waitingFor: waiting ? first : null,
      notJoinedFor: notJoinedFor(file, row, s.profileId, people, now()),
      seenId: seenId(file, s.profileId),
      seenBy: seenBy(file, s.profileId).map((id) => names.get(id) ?? people.find((p) => p.id === id) ?? gone(id)),
      canRemoveOthers: canRemoveOthers && isShared(row.kind) && !closed,
      closed,
      typing: s.engine.typingIn(row.id).map((id) => names.get(id)?.firstName ?? DELETED_MEMBER),
    };
  }

  /**
   * Ends a person's Messages in this app without deleting anything. `before` is their setup that was
   * running, which finishes first so what it opens is closed here.
   */
  async function close(profileId: string, before: Promise<unknown> | null, flush: boolean): Promise<void> {
    await before?.catch(() => null);
    await restoring.get(profileId);
    const s = session;
    if (s?.profileId !== profileId) return;
    // A change still waiting for its upload is stored first: the stored backup is what a new phone restores.
    const waiting = flush && (s.backup.cancel !== null || s.backup.failed);
    s.backup.cancel?.();
    s.backup.cancel = null;
    if (waiting && !(await storeBackup(s)) && s.backup.failed) {
      logWarn("Backup not stored before sign-out", undefined, { route: MESSAGES_ROUTE, step: "sign_out" });
    }
    if (session === s) await closeSession();
    // Backup work already begun ends first, so no key or record it writes outlives the sign-out.
    await s.backup.running;
  }

  /** What was locked is back: catches up on what was sent meanwhile, and stores a backup that couldn't be stored at sign-out. */
  async function afterUnlock(viewer: Viewer): Promise<void> {
    if (watchers.size === 0 || !(await server.enabled(viewer.orgId))) return;
    const s = await setUp(viewer);
    if (s) scheduleBackup(s);
    for (const watcher of watchers) watcher();
  }

  /** False when it can't be read: the warning then says nothing about backup. */
  async function backupIsOff(profileId: string): Promise<boolean> {
    if (!mls || !folder) return false;
    try {
      const record = await createMessageFiles(folder, profileId).backupRecord();
      return !record.on && !(await mls.loadState(backupKeyIdName(profileId)));
    } catch {
      return false;
    }
  }

  const refused = (message: string): WriteResult => ({ ok: false, message });
  const unreadList = (step: string) => new ReadError(logError("Conversations read failed", undefined, { route: MESSAGES_ROUTE, step }));

  /** The conversations the viewer can read, asked without a session: a page names one before this phone is set up. */
  async function readable(viewer: Viewer, step: string): Promise<Listed[]> {
    const rows = await server.list(viewer.orgId);
    if (!rows) throw unreadList(step);
    return rows;
  }

  return {
    messagesEnabled: (viewer) => server.enabled(viewer.orgId),

    async setUpMessages(viewer) {
      if (!keeper) return refused(NOT_AVAILABLE);
      if (await setUp(viewer)) return { ok: true };
      return refused((await keeper.state(viewer.userId)) === "locked" ? LOCKED : NOT_SET_UP);
    },

    async conversations(viewer) {
      const s = await need(viewer, "conversations");
      const [rows] = await Promise.all([list(s, "conversations"), refreshNames(s, [...names.keys()])]);
      const built: ConversationRow[] = [];
      const pushed: SharedConversation[] = [];
      for (const row of rows) {
        let file = await s.engine.file(row.id, row.kind);
        s.engine.noteEpoch(row.id, row.epoch, ofListed(row), row.event);
        if (row.lastSeq > file.cursor || unsent(file).length > 0 || file.nameToSend) {
          await s.engine.sync(row.id, row.kind);
          file = await s.engine.file(row.id, row.kind);
        }
        const people = await others(s, row.id);
        // A conversation the viewer opened and never wrote in is not listed.
        if (file.messages.length === 0 && !file.group.groupId && row.createdBy === s.profileId) continue;
        pushed.push(...pushFrom(row, file, people));
        built.push({
          id: row.id,
          kind: row.kind,
          title: titled(row, file, people),
          people,
          preview: previewOf(file, s.profileId),
          at: newest(file)?.at ?? file.firstSeenAt,
          unread: unreadCount(file, s.profileId),
          notJoinedFor: notJoinedFor(file, row, s.profileId, people, now()),
        });
      }
      await shareNames(s, pushed);
      return built.sort((a, b) => b.at.localeCompare(a.at));
    },

    async messageablePeople(viewer) {
      const people = await server.messageable(viewer.orgId, viewer.userId);
      if (!people) throw new ReadError(logError("People to message read failed", undefined, { route: MESSAGES_ROUTE, step: "people" }));
      return people;
    },

    async startDirect(viewer, personId) {
      const id = await server.startDirect(personId);
      return id ? { ok: true, conversationId: id } : { ok: false, message: "That person can’t be messaged." };
    },

    async startChat(viewer, personIds, name) {
      const chosen = name.trim().slice(0, NAME_MAX);
      if (personIds.length === 0) return { ok: false, message: "Choose at least one person." };
      const s = await setUp(viewer);
      if (!s) return { ok: false, message: NOT_SET_UP };
      const id = await server.startChat(personIds);
      if (!id) return { ok: false, message: "Couldn’t start the chat. One of those people can’t be added." };
      if (chosen) await s.engine.setName(id, chosen);
      return { ok: true, conversationId: id };
    },

    async groupChat(viewer, groupId) {
      // The list holds only what the person can read, so a chat that is off, or a group they aren't in, isn't there.
      return (await readable(viewer, "group_chat")).find((r) => r.kind === "group" && r.groupId === groupId)?.id ?? null;
    },

    async teamChat(viewer, teamId) {
      return (await readable(viewer, "team_chat")).find((r) => r.kind === "team" && r.teamId === teamId)?.id ?? null;
    },

    async eventChat(viewer, eventId) {
      const chats = (await readable(viewer, "event_chat")).filter((r) => r.kind === "event");
      const found = chats.find((r) => r.event?.id === eventId);
      // One listed without its event may be this event's.
      if (!found && chats.some((r) => !r.event)) throw unreadList("event_chat");
      return found?.id ?? null;
    },

    async openConversation(viewer, conversationId) {
      const ended = (what: string) => new ReadError(logError(what, undefined, { route: MESSAGES_ROUTE, step: "resume" }), GONE);
      const s = await need(viewer, "conversation");
      const found = listed.get(conversationId) ?? (await list(s, "conversation")).find((r) => r.id === conversationId);
      if (!found) throw new ReadError(logError("Conversation not found", undefined, { route: MESSAGES_ROUTE, step: "conversation" }));
      let row = found;
      // A catch-up can have listed the chat without reading what it is called.
      if (isShared(row.kind) && !titles.has(row.id)) {
        await readTitles(s, [row]);
        if (session !== s) throw new ReadError(logError("Messages session changed", undefined, { route: MESSAGES_ROUTE, step: "conversation" }));
      }
      const file = await s.engine.file(row.id, row.kind);
      s.engine.noteEpoch(row.id, row.epoch, ofListed(row), row.event);
      const syncing = s.engine.sync(row.id, row.kind).catch(() => undefined);
      // Rows the phone hasn't read yet are waited for a moment, so the conversation opens at the first new one.
      if (row.lastSeq > file.cursor) {
        let stop = () => {};
        await Promise.race([syncing, new Promise<void>((done) => (stop = later(done, OPEN_CATCH_UP_MS)))]);
        stop();
      }
      const held = new Set(names.keys());
      let people = await others(s, row.id, [...new Set(file.messages.map((m) => m.sender))]);
      // Wide enough to reach the first unread message, so the conversation opens there.
      // Measured again on each rebuild, since a catch-up that outlasted the wait brings the first unread one later.
      const reach = () => {
        const unreadAt = file.messages.findIndex((m) => m.id === firstUnreadId(file, s.profileId));
        return unreadAt < 0 ? WINDOW : Math.max(WINDOW, file.messages.length - unreadAt + 1);
      };
      let shown = reach();
      // Whether the viewer may remove others' messages now; a failed read keeps what was last known.
      let canRemove = false;
      let roleRead = false;
      let roleReading = false;
      // Counts resumes, so only the latest one's catch-up ends it; null while none runs.
      let resumes = 0;
      let catchingUp: number | null = null;
      const viewNow = () => ({ ...buildView(s, row, file, people, shown, canRemove), catchingUp: catchingUp !== null });
      const store = createStore(viewNow());
      const rebuild = () => {
        shown = Math.max(shown, reach());
        people = people.map((p) => names.get(p.id) ?? p);
        store.set(viewNow());
      };
      const readRole = () => {
        if (!isShared(row.kind) || roleReading) return;
        roleReading = true;
        void server
          .removers(s.orgId, row, [s.profileId])
          .then((leads) => {
            if (!leads) return;
            roleRead = true;
            if (leads.has(s.profileId) === canRemove) return;
            canRemove = leads.has(s.profileId);
            rebuild();
          })
          .catch(() => undefined)
          .finally(() => {
            roleReading = false;
          });
      };
      readRole();
      // A role change writes nothing to the conversation, so an open chat reads the role again on a timer.
      // It also comes round at the moment an event's chat closes, so the open chat turns read-only then.
      let stopRoleTimer = () => {};
      const wait = () => {
        stopRoleTimer();
        const left = file.closesAt ? Date.parse(file.closesAt) - now().getTime() : 0;
        stopRoleTimer = later(reread, left > 0 ? Math.min(left, ROLE_REREAD_MS) : ROLE_REREAD_MS);
      };
      const reread = () => {
        readRole();
        if (store.get().closed !== isClosed(file, now())) rebuild();
        wait();
      };
      if (isShared(row.kind)) wait();
      const listeners = open.get(row.id) ?? new Set<() => void>();
      open.set(row.id, listeners);
      let peopleAt = file.group.epoch;
      const onChange = () => {
        rebuild();
        // A commit can add or remove people, and someone this phone has no name for yet may have written:
        // read them, then show the change.
        const moved = file.group.epoch !== peopleAt;
        // A role read that failed is asked again at the next change, not only when the people change.
        if (moved || !roleRead) readRole();
        if (moved || file.messages.some((m) => m.sender !== s.profileId && !names.has(m.sender))) {
          peopleAt = file.group.epoch;
          void others(s, row.id, file.messages.map((m) => m.sender), moved)
            .then((next) => {
              people = next;
              rebuild();
            })
            .catch(() => undefined);
        }
      };
      listeners.add(onChange);
      // A catch-up that ended before the listener was added still shows.
      void syncing.then(onChange);
      // Not waited for: with no connection the conversation still opens at once, under the names held.
      const inIt = new Set([...people.map((p) => p.id), ...file.messages.map((m) => m.sender)]);
      void refreshNames(s, [...inIt].filter((id) => held.has(id)));

      const post = async (body: Body): Promise<WriteResult> =>
        (await s.engine.post(row.id, row.kind, body)) ? { ok: true } : refused(NOT_SAVED);
      const own = (messageId: string) => file.messages.find((m) => m.id === messageId && m.sender === s.profileId && !m.deleted && !m.removedByChurch);

      const conversation: OpenConversation = {
        get: store.get,
        subscribe: store.subscribe,
        async loadOlder() {
          shown += WINDOW;
          rebuild();
        },
        send(text, mentions, extras = {}) {
          const trimmed = text.trim().slice(0, TEXT_MAX);
          const picked = s.photos ? (extras.photos ?? []).slice(0, PHOTOS_MAX) : [];
          if (!trimmed && picked.length === 0) return;
          const replyTo = extras.replyTo && file.messages.some((m) => m.id === extras.replyTo) ? extras.replyTo : undefined;
          // Chained, so a text sent while an earlier message's photos are still being copied comes after it.
          const queued = (s.sending.get(row.id) ?? Promise.resolve()).then(async () => {
            let photos: StoredPhoto[] = [];
            if (picked.length > 0 && s.photos) {
              if (s.engine.gone(row.id)) return;
              const kept = s.photos;
              const copies = await Promise.allSettled(picked.map((p) => kept.keep(row.id, p)));
              photos = copies.flatMap((c) => (c.status === "fulfilled" ? [c.value] : []));
              // The chat was deleted from the phone while they were copied: the copies go too.
              if (s.engine.gone(row.id)) {
                await kept.drop(row.id, photos.map((p) => p.id));
                return;
              }
              // The message still goes with the photos that could be kept.
              if (photos.length < picked.length) logError("Photo not kept", null, { route: MESSAGES_ROUTE, step: "photo_keep" });
            }
            if (!trimmed && photos.length === 0) return;
            await s.engine.send(row.id, row.kind, trimmed, mentions, { replyTo, photos });
          }).catch((error) => {
            logError("Message with photos not kept", error, { route: MESSAGES_ROUTE, step: "photo_keep" });
          });
          s.sending.set(row.id, queued);
          void queued.then(() => {
            if (s.sending.get(row.id) === queued) s.sending.delete(row.id);
          });
        },
        async photo(photoId) {
          const found = file.messages.flatMap((m) => m.photos ?? []).find((p) => p.id === photoId);
          if (!found || !s.photos) return null;
          return s.photos.open(row.id, found).catch(() => null);
        },
        retry(messageId) {
          void s.engine.retry(row.id, row.kind, messageId).catch(() => undefined);
        },
        async edit(messageId, text, mentions) {
          const trimmed = text.trim().slice(0, TEXT_MAX);
          if (!own(messageId) || !trimmed) return refused("You can only change your own messages.");
          // A message the server doesn't have yet is changed here, and sent as it now reads.
          const done = await s.engine.change(
            row.id,
            row.kind,
            messageId,
            (message) => {
              message.text = trimmed;
              message.mentions = mentions;
            },
            { k: "edit", target: messageId, text: trimmed, mentions },
          );
          return done ? { ok: true } : refused(NOT_SAVED);
        },
        async remove(messageId) {
          if (!own(messageId)) {
            const theirs = file.messages.find((m) => m.id === messageId && !m.deleted && !m.removedByChurch && m.seq !== null);
            if (!isShared(row.kind) || !canRemove || !theirs) return refused("You can only delete your own messages.");
            // The role is read again first: one lost since it was last read hides the button and refuses.
            const leads = await server.removers(s.orgId, row, [s.profileId]).catch(() => null);
            if (leads && !leads.has(s.profileId)) {
              canRemove = false;
              rebuild();
              return refused("You can only delete your own messages.");
            }
            // The other phones act on it only once the server confirms the viewer's role, as this one does.
            return (await s.engine.post(row.id, row.kind, { k: "delete", target: messageId })) ? { ok: true } : refused(NOT_SAVED);
          }
          // Read once the change has run: a send still uploading ahead of it in the queue marks more of these stored.
          const photos = own(messageId)?.photos ?? [];
          const done = await s.engine.change(row.id, row.kind, messageId, (message, held) => removeUnsent(held, message), {
            k: "delete",
            target: messageId,
          });
          const stored = photos.filter((p) => p.uploaded).map((p) => p.path);
          // The sender's own files go from storage too; one that fails stays there, sealed.
          if (done && stored.length > 0) void s.photos?.removeStored(stored).catch(() => undefined);
          return done ? { ok: true } : refused(NOT_SAVED);
        },
        async react(messageId, emoji) {
          const message = file.messages.find((m) => m.id === messageId);
          if (!message || message.seq === null || message.deleted || message.removedByChurch) return refused(NOT_SAVED);
          const on = !reactorsOf(message, emoji).includes(s.profileId);
          return post({ k: "reaction", target: messageId, emoji, on });
        },
        markRead() {
          void s.engine.markRead(row.id, row.kind).catch(() => undefined);
        },
        typing() {
          s.engine.typing(row.id);
        },
        close() {
          listeners.delete(onChange);
          stopRoleTimer();
        },
        async resume() {
          if (session !== s) throw ended("Messages session changed");
          listeners.add(onChange);
          shown = WINDOW;
          const mine = (resumes += 1);
          catchingUp = mine;
          rebuild();
          if (isShared(row.kind)) wait();
          try {
            const still = (await list(s, "conversation")).find((r) => r.id === row.id);
            if (!still) throw ended("Conversation not found");
            row = still;
            s.engine.noteEpoch(row.id, row.epoch, ofListed(row), row.event);
            roleRead = false;
            readRole();
            await s.engine.sync(row.id, row.kind).catch(() => undefined);
          } finally {
            if (catchingUp === mine) {
              catchingUp = null;
              rebuild();
            }
          }
          onChange();
          void refreshNames(s, [...new Set([...people.map((p) => p.id), ...file.messages.map((m) => m.sender)])]);
        },
      };
      return conversation;
    },

    async leaveChat(viewer, conversationId) {
      const s = await setUp(viewer);
      if (!s) return refused(NOT_SET_UP);
      const kind = listed.get(conversationId)?.kind;
      if (kind && kind !== "chat") return refused("Only a chat can be left.");
      if (!(await server.leave(conversationId))) return refused("Couldn’t leave the chat. Check your connection and try again.");
      // The server has let them go, so the leave stands even if this phone's copy can't be deleted now.
      await s.engine.forget(conversationId).catch((error) => {
        logError("Left chat not deleted from the phone", error, { route: MESSAGES_ROUTE, step: "leave_forget" });
      });
      listed.delete(conversationId);
      changed(conversationId);
      return { ok: true };
    },

    async conversationMuted(viewer, conversationId) {
      return server.muted(conversationId, viewer.userId);
    },

    async muteConversation(viewer, conversationId, muted) {
      const kind = listed.get(conversationId)?.kind;
      return (await server.setMuted(conversationId, viewer.userId, muted, !!kind && isShared(kind)))
        ? { ok: true }
        : refused(muted ? "Couldn’t mute this conversation. Try again." : "Couldn’t unmute this conversation. Try again.");
    },

    watchMessages(viewer, onChange) {
      watchers.add(onChange);
      if (session?.profileId !== viewer.userId) void resume(viewer, onChange);
      else if (!stopLive) live();
      // A start that failed, with no connection say, is tried again each time the app comes to the front.
      const unlisten = deps.foreground.listen((active) => {
        if (active && session?.profileId !== viewer.userId) void resume(viewer, onChange);
      });
      return () => {
        unlisten();
        watchers.delete(onChange);
        if (watchers.size === 0) {
          stopLive?.();
          stopLive = null;
        }
      };
    },

    async forgetMessages(profileId) {
      deps.passkeys?.forgetSignIn();
      try {
        await keeper?.forget(profileId);
      } catch (error) {
        throw new Error(logError("Messages not deleted from the phone", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "forget" }));
      }
    },

    signOutChoice: async (profileId) => keeper?.choice(profileId) ?? "none",

    async leaveMessages(profileId, how) {
      deps.passkeys?.forgetSignIn();
      try {
        await keeper?.end(profileId, how);
      } catch (error) {
        // The next sweep finishes it.
        logWarn("Messages not all locked or deleted at sign-out", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "sign_out" });
      }
    },

    async sweepMessages() {
      await keeper?.sweep();
    },

    messagesLock: async (viewer) => keeper?.state(viewer.userId) ?? "open",

    async unlockMessages(viewer, tryAgain) {
      if (!keeper) return "open";
      const { state, opened } = await keeper.unlock(viewer.userId, tryAgain);
      if (opened) void afterUnlock(viewer).catch(() => undefined);
      return state;
    },

    async messagesNotices(viewer) {
      if (!keeper) return { notice: null, warning: "none" };
      const { notice, warn } = await keeper.notices(viewer.userId);
      return { notice, warning: !warn ? "none" : (await backupIsOff(viewer.userId)) ? "backupOff" : "backupOn" };
    },

    async noticeShown(viewer) {
      await keeper?.noticeShown(viewer.userId);
    },

    async dismissPasscodeWarning(viewer) {
      await keeper?.dismissWarning(viewer.userId);
    },

    async offerRestoreOnHome(viewer) {
      try {
        if (!keeper || !mls || !(await server.enabled(viewer.orgId))) return false;
        // A passkey just signed in with may be bringing them back already.
        await restoreAfterSignIn(viewer);
        const s = await setUp(viewer);
        if (!s) return false;
        const record = await backupRecordOf(s);
        if (record.on || record.decided || record.notNowOnHome || (await heldKeyId(s, mls))) return false;
        const stored = await server.storedBackup(s.orgId, s.profileId);
        return session === s && stored !== null && stored !== "none";
      } catch {
        return false;
      }
    },

    async dismissRestoreOnHome(viewer) {
      const s = await setUp(viewer);
      if (!s) return;
      await queued(s, undefined, async () => s.files.saveBackupRecord({ ...(await backupRecordOf(s)), notNowOnHome: true })).catch(() => undefined);
    },

    async backupPrompt(viewer) {
      await restoreAfterSignIn(viewer);
      const s = await setUp(viewer);
      if (!s) return "unknown";
      await noting;
      try {
        const record = await backupRecordOf(s);
        const held = mls ? await heldKeyId(s, mls) : null;
        if (mls && held) void checkStored(s, mls).catch(() => undefined);
        if (held?.unseen && s.backup.seen !== held.keyId) return "unseenKey";
        const stored = record.on || record.decided ? "none" : await server.storedBackup(s.orgId, s.profileId);
        return backupPrompt(record, stored === null || stored === "none" ? stored : stored.passkeys.length > 0 ? "passkey" : "key", now());
      } catch {
        return "unknown";
      }
    },

    async backupStatus(viewer) {
      if (!mls || !folder) return null;
      const s = await setUp(viewer);
      if (!s) return null;
      const record = await backupRecordOf(s).catch(() => null);
      if (!record) return null;
      const held = await heldKeyId(s, mls);
      const stored = await server.storedBackup(s.orgId, s.profileId).catch(() => null);
      if (!record.on && !held) {
        const off: BackupStatus = { state: "off", passkeys: 0 };
        return stored === "none" ? off : { ...off, stored: !stored ? "unknown" : stored.passkeys.length > 0 ? "passkey" : "key" };
      }
      const waiting = unconfirmed(s, held);
      // Another phone can have added a passkey this one hasn't heard of.
      const known = !waiting && stored && stored !== "none" && stored.keyId === (held?.keyId ?? record.keyId) ? stored.passkeys : (held?.passkeys ?? []);
      return { state: waiting ? "waiting" : "on", passkeys: known.length };
    },

    async turnOnBackup(viewer, how, replacing) {
      const s = await setUp(viewer);
      if (!s || !mls) return failed(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      const making: Making = { what: "on", replacing };
      if (how === "key") return seal(s, mls, [], making);
      // Asked before the passkey is, so nobody uses Face ID for an answer that is no.
      const no = mayNot(await beside(s, mls), making);
      if (no) return no;
      const theirs = deps.passkeys ? await deps.passkeys.forBackup() : null;
      if (!theirs) return { ok: false, why: "needs_key" };
      if (theirs.ok) return seal(s, mls, [theirs], making);
      if (theirs.why === "offline") return failed(NOT_TURNED_ON);
      // A key can turn it on now, so nobody is left without a backup until the passkey works.
      return { ok: false, why: theirs.why === "declined" ? "declined" : "needs_key" };
    },

    async makeNewKey(viewer) {
      const s = await setUp(viewer);
      if (!s || !mls) return failed(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      const making: Extract<Making, { what: "new" }> = { what: "new" };
      const now = await beside(s, mls);
      const no = mayNot(now, making);
      if (no || !now) {
        // The upload finds the same, and turns backup off here.
        if (no?.why === "changed") await storeBackup(s);
        return no ?? failed(NO_NEW_KEY);
      }
      // From the server too: this phone may not know that a passkey opens the backup.
      // A backup still waiting to be stored takes the place of the server's, so its passkeys come first.
      const passkeys = [...((now.waiting ? now.held?.passkeys : undefined) ?? [])];
      for (const one of now.stored === "none" ? [] : now.stored.passkeys) if (!passkeys.some((p) => p.id === one.id)) passkeys.push(one);
      making.asked = passkeys.map((one) => one.id);
      if (passkeys.length === 0) return seal(s, mls, [], making);
      if (!deps.passkeys) return { ok: false, why: "needs_key" };
      const confirmedBy: PasskeySecret[] = [];
      const not = new Set<string>();
      for (const { id } of passkeys) {
        // One at a time: asked for together, the phone would let the person confirm only one.
        const theirs = await deps.passkeys.use([id]);
        if (theirs.ok) confirmedBy.push(theirs);
        else not.add(theirs.why);
      }
      if (confirmedBy.length === 0) return { ok: false, why: not.has("declined") ? "declined" : not.has("needs_key") ? "needs_key" : "try_again" };
      const made = await seal(s, mls, confirmedBy, making);
      return made.ok && confirmedBy.length < passkeys.length ? { ...made, dropped: true } : made;
    },

    async backupKey(viewer) {
      const s = await setUp(viewer);
      if (!s || !mls) return { ok: false, why: "unreadable" };
      // A new key is written here before the server has it, and taken back if refused: the answer waits for that, not for uploads.
      for (;;) {
        const making = s.backup.making;
        await making;
        const answer = await keyHere(s, mls);
        if (making === s.backup.making) return answer;
      }
    },

    async keySeen(viewer, key) {
      const m = mls;
      if (!m) return;
      // Known at once, even while an upload holds the queue.
      const known = (async () => {
        const s = await setUp(viewer);
        if (!s) return null;
        const shown = (await heldKeyId(s, m))?.keyId ?? null;
        // A page still showing a key that has since been replaced says nothing about the new one.
        if (key !== undefined && (await loadKey(s, m)) !== key) return null;
        s.backup.seen = shown;
        return { s, shown };
      })();
      noting = known.then(
        () => undefined,
        () => undefined,
      );
      const noted = await known;
      if (!noted) return;
      const { s, shown } = noted;
      await queued(s, undefined, async () => {
        const held = await heldKeyId(s, m);
        if (held?.unseen && held.keyId === shown) await m.saveState(backupKeyIdName(s.profileId), heldKeyIdBytes({ ...held, unseen: undefined }));
      }).catch(() => undefined);
    },

    async turnOffBackup(viewer) {
      const s = await setUp(viewer);
      if (!s || !mls) return refused(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      const m = mls;
      const waiting = s.backup.cancel !== null;
      s.backup.cancel?.();
      s.backup.cancel = null;
      // In turn with uploads and new keys, so neither can store the backup again or be undone by this.
      const done = await queued(s, no(NOT_TURNED_OFF), async (): Promise<TurnedOff> => {
        try {
          const record = await backupRecordOf(s);
          // Read without a fallback: a keychain that can't answer mustn't make this phone's backup look like another's.
          const held = parseHeldKeyId(await m.loadState(backupKeyIdName(s.profileId)));
          const keyId = held?.keyId ?? record.keyId;
          // This phone's own, or the one its unanswered write was to replace. Another phone's stays.
          const mine = [...(keyId ? [keyId] : []), ...(unconfirmed(s, held) ? (held?.replaces ?? []) : [])];
          await s.files.saveBackupRecord({ ...record, on: false });
          const left = await server.deleteBackup(s.orgId, s.profileId, mine);
          if (left === null) {
            await s.files.saveBackupRecord(record);
            return no(NOT_TURNED_OFF);
          }
          await forgetKey(s, m);
          await s.files.saveBackupRecord({ ...record, on: false, keyId: null });
          return left === "another" ? { ok: true, another: true } : { ok: true };
        } catch {
          return no(NOT_TURNED_OFF);
        }
      });
      if (!done.ok && waiting) scheduleBackup(s);
      return done;
    },

    async dismissBackupOffer(viewer) {
      const s = await setUp(viewer);
      if (!s) return;
      const record = await backupRecordOf(s).catch(() => null);
      if (!record) return;
      const at = now().toISOString();
      if (!record.offeredAt) await s.files.saveBackupRecord({ ...record, offeredAt: at });
      else if (!record.remindedAt) await s.files.saveBackupRecord({ ...record, remindedAt: at });
    },

    async startFresh(viewer) {
      const s = await setUp(viewer);
      if (!s) return;
      const record = await backupRecordOf(s).catch(() => null);
      if (record && !record.on) await s.files.saveBackupRecord({ ...record, decided: true, fresh: true });
    },

    async restoreBackup(viewer, typed): Promise<Restored> {
      // Not a key at all: no try is spent on it.
      const key = readKey(typed);
      if (!key) return { ok: false, why: "wrong_key" };
      const s = await setUp(viewer);
      if (!s || !mls) return failed(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      return restoreWith(s, mls, viewer, key, null);
    },

    async restoreWithPasskey(viewer): Promise<Restored> {
      const s = await setUp(viewer);
      if (!s || !mls) return failed(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      const stored = await server.storedBackup(s.orgId, s.profileId).catch(() => null);
      if (stored === null) return failed(NOT_RESTORED);
      if (stored === "none") return failed(NOTHING_TO_RESTORE);
      if (stored.passkeys.length === 0 || !deps.passkeys) return { ok: false, why: "needs_key" };
      const theirs = await deps.passkeys.use(stored.passkeys.map((one) => one.id));
      if (!theirs.ok) return theirs.why === "offline" ? failed(NOT_RESTORED) : { ok: false, why: theirs.why };
      return restoreBy(s, mls, viewer, stored, theirs);
    },

    restoreAfterSignIn,

    async backupOnHere(viewer) {
      if (!mls || !folder) return false;
      try {
        // What tells whose backup is stored is locked too, so only no backup at all is an answer.
        if ((await keeper?.state(viewer.userId)) === "locked") {
          return (await server.storedBackup(viewer.orgId, viewer.userId)) === "none" ? false : "locked";
        }
        const s = session?.profileId === viewer.userId ? session : null;
        const held = parseHeldKeyId(await mls.loadState(backupKeyIdName(viewer.userId)));
        const files = s?.files ?? createMessageFiles(folder, viewer.userId);
        const record = s ? await backupRecordOf(s) : await files.backupRecord();
        // A held key counts only beside this install's device: iOS keeps the key when the app is deleted.
        if (!record.on && !(held && (await files.device()))) return false;
        // Another phone may have made a new key or turned backup off, which this one finds out at its next upload.
        const stored = await server.storedBackup(viewer.orgId, viewer.userId);
        if (stored === null) throw new Error("The stored backup couldn't be read");
        return isOurs(stored, held, record, unconfirmed(s, held));
      } catch (error) {
        throw new ReadError(logError("Backup on this phone read failed", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "backup_here" }));
      }
    },

    async openBackupWith(viewer, { id, secret }) {
      const s = await setUp(viewer);
      if (!s || !mls) return false;
      const m = mls;
      return queued(s, false, async () => {
        try {
          const now = await beside(s, m);
          const key = await loadKey(s, m);
          const keyId = now?.held?.keyId ?? now?.record?.keyId;
          if (!now?.ours || !key || !keyId || session !== s) return false;
          const passkey: SealedKey = { id, sealed: await sealKey(m, secret, { profileId: s.profileId, keyId, key }) };
          const { held } = now;
          const keep = async () => {
            if (!held) return;
            const passkeys = [...(held.passkeys ?? []).filter((one) => one.id !== id), passkey];
            await m.saveState(backupKeyIdName(s.profileId), heldKeyIdBytes({ ...held, passkeys }));
          };
          if (now.waiting) {
            // The server may not hold this backup yet: the copy goes with it when it is stored again.
            await keep();
            scheduleBackup(s);
            return true;
          }
          if (!(await server.savePasskey(s.orgId, s.profileId, keyId, passkey))) return false;
          // It opens the backup now, whether or not this phone could note that.
          await keep().catch(() => undefined);
          return true;
        } catch (error) {
          logWarn("Backup passkey not added", { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step: "add_passkey" });
          return false;
        }
      });
    },

    async exportMessages(viewer) {
      const s = await setUp(viewer);
      if (!s) return no(mls && folder ? NOT_SET_UP : NOT_AVAILABLE);
      try {
        const rows = await list(s, "export");
        const sources = [];
        for (const row of rows) {
          const file = await s.engine.file(row.id, row.kind);
          if (file.messages.length === 0 && !file.group.groupId && row.createdBy === s.profileId) continue;
          const named = new Set(file.messages.flatMap((m) => [m.sender, ...m.mentions, ...Object.values(m.reactions).flat()]));
          const people = await others(s, row.id, [...named], false, true);
          if (session !== s) return no(NOT_EXPORTED);
          sources.push({
            kind: row.kind,
            title: titled(row, file, people),
            people: people.map((p) => p.id),
            messages: file.messages.map((m) => ({
              sender: m.sender,
              text: m.text,
              mentions: m.mentions,
              at: m.at,
              edited: m.edited,
              // A message a church admin removed has no text left to export.
              deleted: m.deleted || m.removedByChurch === true,
              sent: m.status === "sent",
              reactions: Object.entries(m.reactions).map(([emoji, by]) => ({ emoji, by })),
            })),
            joinedLate: file.joinedLate && file.group.groupId !== null,
            unopened: file.unopened,
          });
        }
        const nameOf = (id: string) => (id === s.profileId ? "You" : (names.get(id)?.name ?? NAME_UNAVAILABLE));
        return { ok: true, json: messagesExport(sources, nameOf, now().toISOString()) };
      } catch {
        return no(NOT_EXPORTED);
      }
    },
  };
}
