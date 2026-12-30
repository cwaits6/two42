import { isUuid } from "./content";
import { fromBytea, toBytea } from "./identity";
import { applyRemovals, emptyConversation, NO_GROUP, parseConversation, type ConversationFile } from "./store";

/**
 * The person's Messages key: 24 characters from Crockford's base32, 120 random
 * bits. Read back with spaces, dashes, lower case and the letters people mix
 * up with digits (O, I, L) all forgiven.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const KEY_LENGTH = 24;
const KEY_BYTES = 15;

/** Beside the person's conversation files: what this phone remembers about backing up. */
export const BACKUP_RECORD_FILE = "backup.json";

/** Where this phone keeps the person's Messages key, so it can keep the backup current. */
export function backupKeyName(profileId: string): string {
  return `msg-backup-${profileId}`;
}

/**
 * Where this phone keeps the id of the key it holds, beside the key, so the two survive a restart
 * together. `confirmed` once the server is known to hold a backup sealed with it.
 */
export function backupKeyIdName(profileId: string): string {
  return `msg-backup-id-${profileId}`;
}

/** The Messages key sealed for one passkey: its credential id, and what its secret opens. */
export type SealedKey = { id: string; sealed: Uint8Array };

/** `unproven` when it is only what the server held at a restore: nothing here made or opened it. */
export type HeldPasskey = SealedKey & { unproven?: boolean };

/**
 * `passkeys` are stored with the backup, so an upload tried again after a lost answer stores them too.
 * `replaces` names the backups that first upload was to take the place of, so one tried again
 * leaves any other alone. `unseen` until the person has copied, shared or closed the page with this key.
 */
export type HeldKeyId = {
  keyId: string;
  confirmed: boolean;
  passkeys?: HeldPasskey[];
  replaces?: string[];
  unseen?: boolean;
};

export function heldKeyIdBytes({ passkeys, ...held }: HeldKeyId): Uint8Array {
  const kept = passkeys?.map(({ id, sealed, unproven }) => ({ id, sealed: toBytea(sealed), unproven: unproven || undefined }));
  return new TextEncoder().encode(JSON.stringify({ ...held, passkeys: kept?.length ? kept : undefined }));
}

type KeptPasskey = { id?: unknown; sealed?: unknown; unproven?: unknown };

function heldPasskeys(kept: unknown): HeldPasskey[] {
  if (!Array.isArray(kept)) return [];
  return (kept as (KeptPasskey | null)[]).flatMap((one) => {
    const sealed = fromBytea(one?.sealed);
    return sealed && typeof one?.id === "string" ? [{ id: one.id, sealed, ...(one.unproven === true ? { unproven: true } : {}) }] : [];
  });
}

export function parseHeldKeyId(bytes: Uint8Array | null): HeldKeyId | null {
  if (!bytes) return null;
  try {
    const held = JSON.parse(new TextDecoder().decode(bytes)) as {
      keyId?: unknown;
      confirmed?: unknown;
      passkeys?: unknown;
      /** What versions that knew of one passkey kept, and whether they had opened it. */
      passkey?: KeptPasskey;
      replaces?: unknown;
      unseen?: unknown;
      unproven?: unknown;
    };
    if (typeof held.keyId !== "string" || !isUuid(held.keyId)) return null;
    const passkeys = heldPasskeys(held.passkeys ?? (held.passkey ? [{ ...held.passkey, unproven: held.unproven }] : []));
    return {
      keyId: held.keyId,
      confirmed: held.confirmed === true,
      ...(passkeys.length > 0 ? { passkeys } : {}),
      ...(Array.isArray(held.replaces) ? { replaces: held.replaces.filter(isUuid) } : {}),
      ...(held.unseen === true ? { unseen: true } : {}),
    };
  } catch {
    return null;
  }
}

/** A new key from `random`, which must hold at least 15 random bytes. */
export function newMessagesKey(random: Uint8Array): string {
  if (random.length < KEY_BYTES) throw new Error("A Messages key needs 15 random bytes.");
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of random.subarray(0, KEY_BYTES)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out;
}

/** The key as the person reads it: six groups of four. */
export function keyGroups(key: string): string[] {
  return key.match(/.{1,4}/g) ?? [];
}

/** The key as it is saved and shared: the groups joined by dashes, which AutoFill fills back as typed. */
export function savedKey(key: string): string {
  return keyGroups(key).join("-");
}

/** The key in `typed`, or null when it can't be one. */
export function readKey(typed: string): string | null {
  const plain = typed
    .toUpperCase()
    .replace(/[\s\-–—]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (plain.length !== KEY_LENGTH) return null;
  for (const c of plain) if (!ALPHABET.includes(c)) return null;
  return plain;
}

/** The bytes Argon2id stretches: the key's own characters, never anything derived from it. */
export function keyBytes(key: string): Uint8Array {
  return new TextEncoder().encode(key);
}

/**
 * What the phone remembers about backing up, beside its conversations.
 * `decided`: this phone made the backup, restored it, or started fresh, so it
 * never offers to restore. `keyId`: the random id stored with the backup for
 * the key this phone keeps, never derived from the key. `fresh`: the person
 * chose Start fresh, and this phone has had no backup on since. `notNowOnHome`:
 * they passed on Home's offer to restore; Messages still asks.
 */
export type BackupRecord = {
  on: boolean;
  offeredAt: string | null;
  remindedAt: string | null;
  decided: boolean;
  keyId: string | null;
  fresh: boolean;
  notNowOnHome: boolean;
};

export const NO_BACKUP_RECORD: BackupRecord = { on: false, offeredAt: null, remindedAt: null, decided: false, keyId: null, fresh: false, notNowOnHome: false };

export function parseBackupRecord(raw: string | null): BackupRecord {
  if (!raw) return { ...NO_BACKUP_RECORD };
  try {
    const r = JSON.parse(raw) as Partial<BackupRecord>;
    return {
      on: r.on === true,
      offeredAt: typeof r.offeredAt === "string" ? r.offeredAt : null,
      remindedAt: typeof r.remindedAt === "string" ? r.remindedAt : null,
      decided: r.decided === true,
      keyId: typeof r.keyId === "string" ? r.keyId : null,
      fresh: r.fresh === true,
      notNowOnHome: r.notNowOnHome === true,
    };
  } catch {
    return { ...NO_BACKUP_RECORD };
  }
}

/** One reminder, this long after Not now. */
export const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * What Messages shows before the list. `restore` while a backup a passkey opens is stored and
 * this phone hasn't made, restored or passed on one, `restoreKey` when only the key opens it;
 * `offer` the first time; `remind` once, a week after Not now; `unseenKey` while the
 * person hasn't copied, shared or said Done to the key this phone made; `unknown` when it can't be told now, so nothing new
 * is offered. `stored` is how the stored backup opens, null when it couldn't be read.
 */
export type BackupPrompt = "restore" | "restoreKey" | "offer" | "remind" | "unseenKey" | "none" | "unknown";

export function backupPrompt(record: BackupRecord, stored: "passkey" | "key" | "none" | null, now: Date): BackupPrompt {
  if (record.on) return "none";
  if (!record.decided) {
    if (stored === "passkey") return "restore";
    if (stored === "key") return "restoreKey";
    // Unknown: nothing is offered, so a key made here never writes over a backup that is stored.
    if (stored === null) return "unknown";
  }
  if (!record.offeredAt) return "offer";
  if (!record.remindedAt && now.getTime() - Date.parse(record.offeredAt) >= REMIND_AFTER_MS) return "remind";
  return "none";
}

type Backed = { id: string; file: ConversationFile };

/**
 * The opened history of each conversation, and none of its MLS state: a phone
 * that restores it is a new device, let in by the others for what comes next.
 * Only messages the server stored are kept; one still waiting to send belongs
 * to the phone that wrote it.
 */
export function backupPlaintext(conversations: Backed[]): Uint8Array {
  const kept = conversations.map(({ id, file }) => ({
    id,
    file: {
      v: 1,
      kind: file.kind,
      // The group or team, so a restored chat is still deleted once its person has left it.
      of: file.of,
      messages: file.messages.filter((m) => m.seq !== null && !m.unconfirmed).map((m) => ({ ...m, status: "sent" })),
      cursor: file.cursor,
      serverEpoch: file.serverEpoch,
      readSeq: file.readSeq,
      joinedLate: file.joinedLate,
      name: file.name,
      seen: file.seen,
      unopened: file.unopened,
      firstSeenAt: file.firstSeenAt,
      removed: file.removed,
    },
  }));
  return new TextEncoder().encode(JSON.stringify({ v: 1, conversations: kept }));
}

/** The conversations a backup holds, ready to be written as this phone's files; null when it isn't one. */
export function restoredConversations(plaintext: Uint8Array, now: string): Backed[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { v, conversations: list } = parsed as { v?: unknown; conversations?: unknown };
  if (v !== 1 || !Array.isArray(list)) return null;
  const out: Backed[] = [];
  for (const entry of list as { id?: unknown; file?: unknown }[]) {
    if (!isUuid(entry?.id) || typeof entry.file !== "object" || entry.file === null) continue;
    const base = emptyConversation("direct", now);
    const file = parseConversation(JSON.stringify({ ...base, ...(entry.file as object), group: NO_GROUP }));
    if (!file) continue;
    out.push({
      id: entry.id,
      file: { ...file, group: { ...NO_GROUP }, devices: {}, devicesStale: false, posted: {}, nameToSend: null, seenSent: null, dropped: [] },
    });
  }
  return out;
}

/**
 * A backed-up conversation laid into one this phone already holds: its
 * messages the phone lacks go in, in the server's order, and the phone keeps
 * its own place in the group.
 */
export function mergeConversation(local: ConversationFile, backed: ConversationFile): ConversationFile {
  const have = new Set(local.messages.map((m) => m.id));
  const missing = backed.messages.filter((m) => !have.has(m.id));
  if (missing.length === 0) return local;
  const stored = [...missing, ...local.messages.filter((m) => m.seq !== null)].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const merged: ConversationFile = {
    ...local,
    messages: [...stored, ...local.messages.filter((m) => m.seq === null)],
    name: local.name ?? backed.name,
    readSeq: Math.max(local.readSeq, backed.readSeq),
    firstSeenAt: backed.firstSeenAt < local.firstSeenAt ? backed.firstSeenAt : local.firstSeenAt,
    removed: [...local.removed],
    dropped: [...local.dropped],
  };
  // A removal can reach this phone before its message, so a restored copy loses its text here too.
  applyRemovals(merged, [...new Set([...local.removed, ...backed.removed])]);
  return merged;
}
