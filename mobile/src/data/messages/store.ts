import type { ReactionInUse } from "@/shared/reactionUsage";

import { decodeBody, encodeBody, isPhotoPath, isUuid, type Body, type PhotoRef } from "./content";
import { isShared, type ChatMessage, type ConversationKind, type MessageStatus, type Remover } from "./types";

/**
 * A photo as this phone keeps it. `id` is the last part of its storage key and
 * names its opened copy on this phone. `uploaded` turns true once the
 * viewer's own photo is stored; a received one always is.
 */
export type StoredPhoto = PhotoRef & { id: string; uploaded: boolean };

/** A message as this phone keeps it. `seq` is the server's number once it is stored there. */
export type StoredMessage = {
  id: string;
  sender: string;
  text: string;
  mentions: string[];
  at: string;
  seq: number | null;
  edited: boolean;
  deleted: boolean;
  status: MessageStatus;
  /** Who reacted with each emoji, oldest first. */
  reactions: Record<string, string[]>;
  /** Handed to the server with no answer back: it may be stored there. */
  unconfirmed?: boolean;
  /** The server's number for the edit whose text this is. */
  editSeq?: number;
  /** A church admin removed it. Set only from the server's own list of removals. */
  removedByChurch?: true;
  /** The message this one answers. */
  replyTo?: string;
  photos?: StoredPhoto[];
  /** Removed by the group's leader, the team's lead or the event's host, not deleted by its sender. */
  removedBy?: Remover;
};

/**
 * Someone else's removal of a message in a shared chat, kept until the server says
 * whether they lead the group or team or host the event. The row is opened once, so this is all that is left of it.
 */
export type Removal = { target: string; by: string };

/** A staged commit's request to the server, byteas as text, kept to send again unchanged. */
export type CommitRequest = {
  epoch: number;
  commit: string;
  welcome: string | null;
  welcomeDeviceIds: string[];
  settles: string[];
};

/** Where this phone stands in the conversation's MLS group. */
export type GroupState = {
  /** The group's id as text; null while this phone is in no group for the conversation. */
  groupId: string | null;
  epoch: number;
  /** A commit this phone staged and has not heard the server's answer for. */
  staged: boolean;
  /** The staged commit's request, once it may have reached the server. */
  unanswered: CommitRequest | null;
};

export const NO_GROUP: GroupState = { groupId: null, epoch: 0, staged: false, unanswered: null };

/** A device the server said a person's: `gone` once the server stopped listing it. */
export type KnownDevice = { p: string; gone?: true };

/**
 * Everything this phone keeps for one conversation: one file. Opened messages
 * live only here, since a message opens once and the server holds ciphertext.
 */
export type ConversationFile = {
  v: 1;
  kind: ConversationKind;
  /** The group or the team whose chat this is, to ask later whether the person is still in it. */
  of: string | null;
  /** When an event's chat closes, as the server last said; null for every other kind, and until then. */
  closesAt: string | null;
  /** The newest row stored in an event's chat before the person last came into it, as the server last said. Nothing up to it is kept. */
  since: number;
  /** Sent messages by sequence number, then those not stored on the server yet, oldest first. */
  messages: StoredMessage[];
  /** The newest server row this phone has dealt with. */
  cursor: number;
  /** The conversation's epoch on the server, as far as this phone has seen. 0 until its first commit. */
  serverEpoch: number;
  /** The newest row the viewer has read. */
  readSeq: number;
  group: GroupState;
  /** Rows were stored before this phone held keys, so it can't open them. */
  joinedLate: boolean;
  name: string | null;
  /** A chat name the others haven't been sent yet: one the viewer chose, or the current one after people were added. */
  nameToSend: string | null;
  /** The newest message each other person has seen, by their id. */
  seen: Record<string, string>;
  /** The message the viewer last told the others they had seen. */
  seenSent: string | null;
  /** Rows that would not open. A count only: nothing of a row is kept. */
  unopened: number;
  firstSeenAt: string;
  /** The person each device that has been in the conversation is registered to, by device id. */
  devices: Record<string, KnownDevice>;
  /** A commit since the devices were read could have let in a device they don't list. */
  devicesStale: boolean;
  /** Edits, deletions and reactions handed to the server whose answer hasn't come, by row id. */
  posted: Record<string, Body>;
  /** The messages the server lists as removed by a church admin, stored here yet or not. */
  removed: string[];
  /** Photos of deleted messages whose opened copies are still to be removed from this phone. */
  dropped: string[];
  /** Removals waiting for the server to confirm the role of whoever sent them, oldest first. */
  removals: Removal[];
};

export function emptyConversation(kind: ConversationKind, now: string): ConversationFile {
  return {
    v: 1,
    kind,
    of: null,
    closesAt: null,
    since: 0,
    messages: [],
    cursor: 0,
    serverEpoch: 0,
    readSeq: 0,
    group: { ...NO_GROUP },
    joinedLate: false,
    name: null,
    nameToSend: null,
    seen: {},
    seenSent: null,
    unopened: 0,
    firstSeenAt: now,
    devices: {},
    devicesStale: false,
    posted: {},
    removed: [],
    dropped: [],
    removals: [],
  };
}

const isKind = (value: unknown): value is ConversationKind =>
  value === "direct" || value === "chat" || value === "group" || value === "team" || value === "event";

const REMOVERS: Partial<Record<ConversationKind, Remover>> = { group: "leader", team: "teamLead", event: "host" };

/** Whether the conversation is an event's chat past its close: read-only from then on, for everyone. */
export function isClosed(file: Pick<ConversationFile, "kind" | "closesAt">, now: Date): boolean {
  return file.kind === "event" && file.closesAt !== null && now.getTime() >= Date.parse(file.closesAt);
}

function keptRemovals(value: unknown): Removal[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((r: Partial<Removal> | null) => (isUuid(r?.target) && isUuid(r?.by) ? [{ target: r.target, by: r.by }] : []));
}

function isCommitRequest(value: unknown): value is CommitRequest {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Partial<CommitRequest>;
  return (
    typeof r.epoch === "number" &&
    typeof r.commit === "string" &&
    (r.welcome === null || typeof r.welcome === "string") &&
    Array.isArray(r.welcomeDeviceIds) &&
    r.welcomeDeviceIds.every((d) => typeof d === "string") &&
    Array.isArray(r.settles) &&
    r.settles.every((d) => typeof d === "string")
  );
}

function knownDevices(value: unknown): Record<string, KnownDevice> {
  const out: Record<string, KnownDevice> = {};
  if (typeof value !== "object" || value === null) return out;
  for (const [id, known] of Object.entries(value as Record<string, unknown>)) {
    const p = (known as Partial<KnownDevice> | null)?.p;
    if (typeof p === "string") out[id] = (known as KnownDevice).gone === true ? { p, gone: true } : { p };
  }
  return out;
}

function isMessage(value: unknown): value is StoredMessage {
  if (typeof value !== "object" || value === null) return false;
  const m = value as Partial<StoredMessage>;
  return (
    typeof m.id === "string" &&
    typeof m.sender === "string" &&
    typeof m.text === "string" &&
    Array.isArray(m.mentions) &&
    typeof m.at === "string" &&
    (m.seq === null || typeof m.seq === "number") &&
    typeof m.status === "string" &&
    typeof m.reactions === "object" &&
    m.reactions !== null
  );
}

function keptPhotos(value: unknown): StoredPhoto[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (p): p is StoredPhoto =>
      typeof p === "object" && p !== null && isUuid(p.id) && isPhotoPath(p.path) && typeof p.key === "string" && typeof p.uploaded === "boolean",
  );
}

/** Drops a reply or photo field this version can't use, keeping the message. */
function keptMessage(message: StoredMessage): StoredMessage {
  const { replyTo, photos, removedBy, ...rest } = message;
  const kept = keptPhotos(photos);
  return {
    ...rest,
    ...(isUuid(replyTo) && { replyTo }),
    ...(kept.length > 0 && { photos: kept }),
    ...(removedBy && Object.values(REMOVERS).includes(removedBy) && { removedBy }),
  };
}

/** The photos a body carries, as this phone keeps them. */
export function storedPhotos(photos: PhotoRef[] | undefined, uploaded: boolean): StoredPhoto[] | undefined {
  if (!photos || photos.length === 0) return undefined;
  return photos.map((p) => ({ ...p, id: p.path.slice(p.path.lastIndexOf("/") + 1), uploaded }));
}

/** The body a message of the viewer's goes out as. */
export function textBody(message: StoredMessage): Body {
  return {
    k: "text",
    text: message.text,
    mentions: message.mentions,
    ...(message.replyTo && { replyTo: message.replyTo }),
    ...(message.photos && { photos: message.photos.map(({ path, key, w, h }) => ({ path, key, w, h })) }),
  };
}

/** Marks a deleted message's photos for removal from this phone. */
function drop(file: ConversationFile, message: StoredMessage): void {
  for (const p of message.photos ?? []) if (!file.dropped.includes(p.id)) file.dropped.push(p.id);
  delete message.photos;
}

function erase(file: ConversationFile, message: StoredMessage): void {
  message.text = "";
  message.mentions = [];
  message.deleted = true;
  message.reactions = {};
  drop(file, message);
}

/**
 * Settles a removal the server has answered for: `confirmed` when whoever sent it leads the
 * group or team or hosts the event. A refused one is dropped and changes nothing. Returns whether a screen changed.
 */
export function applyRemoval(file: ConversationFile, removal: Removal, confirmed: boolean): boolean {
  file.removals = file.removals.filter((r) => !(r.target === removal.target && r.by === removal.by));
  const target = file.messages.find((m) => m.id === removal.target);
  const role = REMOVERS[file.kind];
  if (!confirmed || !role || !target || target.deleted || target.removedByChurch) return false;
  erase(file, target);
  target.removedBy = role;
  return true;
}

/**
 * Drops what was stored in an event's chat up to `since`: someone who left it and is back sees only
 * what was sent from then on. Returns whether anything was dropped.
 */
export function startFrom(file: ConversationFile, since: number): boolean {
  file.since = Math.max(file.since, since);
  const before = file.messages.filter((m) => m.seq !== null && m.seq <= file.since);
  if (before.length === 0) return false;
  for (const m of before) drop(file, m);
  file.messages = file.messages.filter((m) => !before.includes(m));
  const kept = new Set(file.messages.map((m) => m.id));
  file.removals = file.removals.filter((r) => kept.has(r.target));
  file.seen = Object.fromEntries(Object.entries(file.seen).filter(([, target]) => kept.has(target)));
  if (file.seenSent && !kept.has(file.seenSent)) file.seenSent = null;
  file.joinedLate = true;
  return true;
}

function postedBodies(value: unknown): Record<string, Body> {
  const kept: Record<string, Body> = {};
  if (typeof value !== "object" || value === null) return kept;
  for (const [rowId, raw] of Object.entries(value)) {
    if (!isUuid(rowId) || typeof raw !== "object" || raw === null) continue;
    const body = decodeBody(encodeBody(raw as Body));
    if (body) kept[rowId] = body;
  }
  return kept;
}

export function parseConversation(raw: string | null): ConversationFile | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const f = parsed as Partial<ConversationFile>;
  if (
    f.v !== 1 ||
    !isKind(f.kind) ||
    !Array.isArray(f.messages) ||
    !f.messages.every(isMessage) ||
    typeof f.cursor !== "number" ||
    typeof f.readSeq !== "number" ||
    typeof f.group !== "object" ||
    f.group === null ||
    typeof f.firstSeenAt !== "string"
  ) {
    return null;
  }
  return {
    v: 1,
    kind: f.kind,
    of: isShared(f.kind) && isUuid(f.of) ? f.of : null,
    closesAt: f.kind === "event" && typeof f.closesAt === "string" && !Number.isNaN(Date.parse(f.closesAt)) ? f.closesAt : null,
    since: f.kind === "event" && typeof f.since === "number" ? f.since : 0,
    messages: f.messages.map(keptMessage),
    cursor: f.cursor,
    serverEpoch: typeof f.serverEpoch === "number" ? f.serverEpoch : 0,
    readSeq: f.readSeq,
    group: {
      groupId: typeof f.group.groupId === "string" ? f.group.groupId : null,
      epoch: typeof f.group.epoch === "number" ? f.group.epoch : 0,
      staged: f.group.staged === true,
      unanswered: f.group.staged === true && isCommitRequest(f.group.unanswered) ? f.group.unanswered : null,
    },
    joinedLate: f.joinedLate === true,
    name: typeof f.name === "string" ? f.name : null,
    nameToSend: typeof f.nameToSend === "string" ? f.nameToSend : null,
    seen: typeof f.seen === "object" && f.seen !== null ? f.seen : {},
    seenSent: typeof f.seenSent === "string" ? f.seenSent : null,
    unopened: typeof f.unopened === "number" ? f.unopened : 0,
    firstSeenAt: f.firstSeenAt,
    devices: knownDevices(f.devices),
    devicesStale: f.devicesStale === true,
    posted: postedBodies(f.posted),
    removed: Array.isArray(f.removed) ? f.removed.filter((id): id is string => typeof id === "string") : [],
    dropped: Array.isArray(f.dropped) ? f.dropped.filter(isUuid) : [],
    removals: isShared(f.kind) ? keptRemovals(f.removals) : [],
  };
}

function place(messages: StoredMessage[], message: StoredMessage): void {
  if (message.seq === null) {
    messages.push(message);
    return;
  }
  let at = messages.length;
  while (at > 0) {
    const before = messages[at - 1];
    if (before.seq !== null && before.seq < message.seq) break;
    at -= 1;
  }
  messages.splice(at, 0, message);
}

function blank(file: ConversationFile, message: StoredMessage): void {
  message.text = "";
  message.mentions = [];
  message.reactions = {};
  message.removedByChurch = true;
  drop(file, message);
}

/**
 * Takes the server's list of the conversation's removed messages: each one
 * stored here loses its text, and the rest are remembered for when they are.
 * Called with nothing else: no opened message can add to the list, since
 * anyone in the conversation could send one. Returns whether a screen changed.
 */
export function applyRemovals(file: ConversationFile, messageIds: string[]): boolean {
  let changed = false;
  for (const id of messageIds) {
    if (!file.removed.includes(id)) file.removed.push(id);
    const message = file.messages.find((m) => m.id === id);
    if (!message || message.removedByChurch) continue;
    blank(file, message);
    changed = true;
  }
  return changed;
}

/** Whether every one of the ids is already in the conversation's list. */
export function knowsRemovals(file: ConversationFile, messageIds: string[]): boolean {
  return messageIds.every((id) => file.removed.includes(id));
}

/** Where an opened row came from. `sender` is a person's id. */
export type Origin = { id: string; sender: string; at: string; seq: number | null };

/**
 * Applies one opened body. An edit, a delete or a reaction counts only from
 * someone entitled to it: a message is changed by its sender alone. In a
 * shared chat a delete from anyone else changes nothing here: it is kept in
 * `removals` for `applyRemoval`, once the server has said whether they may
 * remove it. Returns whether anything a screen shows changed.
 */
export function applyBody(file: ConversationFile, origin: Origin, body: Body): boolean {
  const target = "target" in body ? file.messages.find((m) => m.id === body.target) : undefined;
  switch (body.k) {
    case "text": {
      if (file.messages.some((m) => m.id === origin.id)) return false;
      const message: StoredMessage = {
        id: origin.id,
        sender: origin.sender,
        text: body.text,
        mentions: body.mentions,
        at: origin.at,
        seq: origin.seq,
        edited: false,
        deleted: false,
        status: "sent",
        reactions: {},
        ...(body.replyTo && { replyTo: body.replyTo }),
        ...(body.photos && { photos: storedPhotos(body.photos, true) }),
      };
      if (file.removed.includes(origin.id)) blank(file, message);
      place(file.messages, message);
      return true;
    }
    case "edit":
      if (!target || target.sender !== origin.sender || target.deleted || target.removedByChurch) return false;
      // A phone applies its own edit when the server stores it, so an earlier one can be fetched after it.
      if (origin.seq !== null && typeof target.editSeq === "number" && target.editSeq >= origin.seq) return false;
      target.text = body.text;
      target.mentions = body.mentions;
      target.edited = true;
      if (origin.seq !== null) target.editSeq = origin.seq;
      return true;
    case "delete":
      if (!target || target.deleted || target.removedByChurch) return false;
      if (target.sender !== origin.sender) {
        const waiting = file.removals.some((r) => r.target === target.id && r.by === origin.sender);
        if (isShared(file.kind) && !waiting) file.removals.push({ target: target.id, by: origin.sender });
        return false;
      }
      erase(file, target);
      return true;
    case "reaction": {
      if (!target || target.deleted || target.removedByChurch) return false;
      const who = reactorsOf(target, body.emoji);
      const has = who.includes(origin.sender);
      if (has === body.on) return false;
      const next = body.on ? [...who, origin.sender] : who.filter((id) => id !== origin.sender);
      // Defined, not assigned: an emoji named `__proto__` would otherwise replace the prototype.
      if (next.length > 0) Object.defineProperty(target.reactions, body.emoji, { value: next, enumerable: true, writable: true, configurable: true });
      else delete target.reactions[body.emoji];
      return true;
    }
    case "seen":
      if (!target || file.seen[origin.sender] === body.target) return false;
      file.seen[origin.sender] = body.target;
      return true;
    case "name":
      if (file.kind !== "chat" || file.name === body.name) return false;
      file.name = body.name;
      return true;
    case "typing":
      return false;
  }
}

export type Extras = { replyTo?: string; photos?: StoredPhoto[] };

/** The viewer's own message, shown before the server has it. */
export function addOwn(
  file: ConversationFile,
  id: string,
  sender: string,
  text: string,
  mentions: string[],
  at: string,
  extras: Extras = {},
): void {
  file.messages.push({
    id,
    sender,
    text,
    mentions,
    at,
    seq: null,
    edited: false,
    deleted: false,
    status: "sending",
    reactions: {},
    ...(extras.replyTo && { replyTo: extras.replyTo }),
    ...(extras.photos && extras.photos.length > 0 && { photos: extras.photos }),
  });
}

/** Removes a message the server never got, and marks its photos for removal. */
export function removeUnsent(file: ConversationFile, message: StoredMessage): void {
  drop(file, message);
  file.messages.splice(file.messages.indexOf(message), 1);
}

export function setStatus(file: ConversationFile, id: string, status: MessageStatus): boolean {
  const message = file.messages.find((m) => m.id === id);
  if (!message || message.seq !== null || message.status === status) return false;
  message.status = status;
  return true;
}

/** The server stored the viewer's message under this number. */
export function markSent(file: ConversationFile, id: string, seq: number, at: string | null): boolean {
  const index = file.messages.findIndex((m) => m.id === id);
  if (index < 0 || file.messages[index].seq !== null) return false;
  const [message] = file.messages.splice(index, 1);
  message.seq = seq;
  message.status = "sent";
  delete message.unconfirmed;
  if (at) message.at = at;
  place(file.messages, message);
  return true;
}

/** The viewer's messages still to send, oldest first. A failed one waits for its own retry. */
/** Who reacted with `emoji`; an emoji that names something every object inherits, such as `constructor`, has nobody. */
export function reactorsOf(message: StoredMessage, emoji: string): string[] {
  return Object.prototype.hasOwnProperty.call(message.reactions, emoji) ? (message.reactions[emoji] ?? []) : [];
}

export function unsent(file: ConversationFile): StoredMessage[] {
  return file.messages.filter((m) => m.seq === null && (m.status === "sending" || m.status === "waiting"));
}

function isUnread(file: ConversationFile, message: StoredMessage, selfId: string): boolean {
  return message.seq !== null && message.seq > file.readSeq && message.sender !== selfId && !message.deleted && !message.removedByChurch;
}

/** Worked out here: the server's newest sequence number also counts reactions, Seen and commits. */
export function unreadCount(file: ConversationFile, selfId: string): number {
  return file.messages.filter((m) => isUnread(file, m, selfId)).length;
}

export function firstUnreadId(file: ConversationFile, selfId: string): string | null {
  return file.messages.find((m) => isUnread(file, m, selfId))?.id ?? null;
}

/** Marks everything read. Returns the newest message from someone else, to tell them it was seen. */
export function markAllRead(file: ConversationFile, selfId: string): { changed: boolean; newestOther: string | null } {
  let newest = file.readSeq;
  let newestOther: string | null = null;
  for (const m of file.messages) {
    if (m.seq === null) continue;
    newest = Math.max(newest, m.seq);
    if (m.sender !== selfId) newestOther = m.id;
  }
  const changed = newest !== file.readSeq;
  file.readSeq = newest;
  return { changed, newestOther };
}

/**
 * In a shared chat: the other people who have read the viewer's latest message,
 * which is anyone whose read point is at or after it.
 */
export function seenBy(file: ConversationFile, selfId: string): string[] {
  if (!isShared(file.kind)) return [];
  const latest = latestOwn(file, selfId);
  if (!latest || latest.seq === null) return [];
  const at = latest.seq;
  return Object.entries(file.seen).flatMap(([person, target]) => {
    if (person === selfId) return [];
    const seq = file.messages.find((m) => m.id === target)?.seq ?? 0;
    return seq >= at ? [person] : [];
  });
}

function latestOwn(file: ConversationFile, selfId: string): StoredMessage | null {
  for (let i = file.messages.length - 1; i >= 0; i -= 1) {
    const m = file.messages[i];
    if (m.sender === selfId && !m.deleted && !m.removedByChurch && m.seq !== null) return m;
  }
  return null;
}

/**
 * The viewer's message that shows Seen. In a direct message: their newest at or before what the
 * other person has seen. In a shared chat: their latest, once anyone else has read it.
 */
export function seenId(file: ConversationFile, selfId: string): string | null {
  if (isShared(file.kind)) return seenBy(file, selfId).length > 0 ? (latestOwn(file, selfId)?.id ?? null) : null;
  if (file.kind !== "direct") return null;
  let upTo = 0;
  for (const [person, target] of Object.entries(file.seen)) {
    if (person === selfId) continue;
    const seq = file.messages.find((m) => m.id === target)?.seq ?? 0;
    upTo = Math.max(upTo, seq);
  }
  let found: string | null = null;
  for (const m of file.messages) {
    if (m.seq !== null && m.seq <= upTo && m.sender === selfId && !m.deleted && !m.removedByChurch) found = m.id;
  }
  return found;
}

export function newest(file: ConversationFile): StoredMessage | null {
  return file.messages[file.messages.length - 1] ?? null;
}

/** A stored message as a screen shows it. `nameOf` gives "You" for the viewer. */
export function toChatMessage(message: StoredMessage, selfId: string, nameOf: (id: string) => string): ChatMessage {
  const reactions: ReactionInUse[] = Object.entries(message.reactions).map(([emoji, who]) => ({
    emoji,
    count: who.length,
    mine: who.includes(selfId),
    names: who.map(nameOf),
  }));
  return {
    id: message.id,
    senderId: message.sender,
    mine: message.sender === selfId,
    text: message.text,
    mentions: message.mentions,
    at: message.at,
    edited: message.edited,
    deleted: message.deleted,
    removedByChurch: message.removedByChurch === true,
    status: message.status,
    reactions,
    replyTo: message.replyTo ?? null,
    photos: (message.photos ?? []).map(({ id, w, h }) => ({ id, w, h })),
    removedBy: message.deleted ? (message.removedBy ?? null) : null,
  };
}
