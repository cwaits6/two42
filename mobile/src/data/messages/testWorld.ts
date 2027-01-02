import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

import { ReadError } from "@/data/backend";
import type { Viewer } from "@/data/types";
import type { MessageShare } from "@/push/messageShare";

import { checkedStateName } from "../../../modules/two42-mls/src/stateName";

import type { SealedKey } from "./backup";
import type { Mls, Processed } from "./device";
import { memoryFolder } from "./files";
import { createMessages, type Foreground } from "./index";
import type { SavedSession } from "./lock";
import type { Passkeys } from "./passkey";
import type { PhotoCrypto, PhotoDisk, PhotoStorage } from "./photos";
import type { ChatEvent, ChatTitles, Claimed, Listed, MessagesServer, PendingChange, ServerRow, Stored } from "./server";
import type { SignInAnswer } from "./signInState";
import { fakeLock } from "./testLock";
import type { ChatPerson, ConversationKind } from "./types";

// A server and an MLS module for unit tests. The server keeps the rules of the
// real one that the engine leans on: one ordered log per conversation, a send
// or a commit refused unless made in the current epoch, a welcome returned
// only to its device, key packages handed out once, and changes queued once a
// conversation has its first commit. The module keeps the state machine of the
// real one (stage, then merge or clear; a message's key is used once, and what
// it or a commit came to is kept until forgotten) with no cryptography: a "ciphertext"
// is a tagged envelope the test can tell from plaintext only by its tag.

const enc = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const dec = (bytes: Uint8Array): Record<string, unknown> => JSON.parse(new TextDecoder().decode(bytes));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export class FakeMlsError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

type Group = { epoch: number; members: string[]; staged: { commit: string; members: string[] } | null };
type Device = {
  identity: string;
  groups: Map<string, Group>;
  /** Messages whose key is used up. */
  used: Set<string>;
  /** What a used-up message opened to, by message, until forgotten. */
  opened: Map<string, { gid: string; processed: Processed }>;
  open: boolean;
};

/** `onStore` is told the path of each store file made, as the real module makes a file there. */
export function fakeMls(onStore: (path: string) => void = () => undefined) {
  const stores = new Map<string, Device>();
  const handles: Device[] = [];
  const keychain = new Map<string, Uint8Array>();
  let nonce = 0;
  /** While set, what this phone sends names this identity in its credential instead of its own. */
  const forge: { as: string | null } = { as: null };
  /** While set, processMessage throws this code and changes nothing. */
  const failNext: { code: string | null } = { code: null };

  const device = (handle: number) => {
    const d = handles[handle];
    if (!d?.open) throw new FakeMlsError("unknown_device");
    return d;
  };
  const group = (handle: number, groupId: Uint8Array) => {
    const g = device(handle).groups.get(text(groupId));
    if (!g) throw new FakeMlsError("unknown_group");
    return g;
  };

  const mls: Mls = {
    createStoreKey: async () => new Uint8Array(32).fill(7),
    async createDevice(identity, store) {
      if (stores.has(store.path)) throw new FakeMlsError("store_exists");
      const d: Device = { identity: text(identity), groups: new Map(), used: new Set(), opened: new Map(), open: true };
      stores.set(store.path, d);
      onStore(store.path);
      return handles.push(d) - 1;
    },
    async openDevice(store) {
      const d = stores.get(store.path);
      if (!d) throw new FakeMlsError("invalid_state");
      if (d.open) throw new FakeMlsError("store_in_use");
      d.open = true;
      return handles.push(d) - 1;
    },
    async closeDevice(handle) {
      device(handle).open = false;
    },
    devicePublicKey: async (handle) => enc({ key: device(handle).identity }),
    async createKeyPackages(handle, count) {
      const { identity } = device(handle);
      return Array.from({ length: count }, () => enc({ kp: identity, n: (nonce += 1) }));
    },
    async createGroup(handle, groupId) {
      const d = device(handle);
      if (d.groups.has(text(groupId))) throw new FakeMlsError("group_exists");
      d.groups.set(text(groupId), { epoch: 0, members: [d.identity], staged: null });
    },
    async addMembers(handle, groupId, keyPackages) {
      const g = group(handle, groupId);
      if (g.staged) throw new FakeMlsError("pending_commit");
      const added = keyPackages.map((kp) => dec(kp).kp as string);
      const members = [...g.members, ...added];
      const commit = enc({ t: "commit", gid: text(groupId), from: g.epoch, members, n: (nonce += 1) });
      g.staged = { commit: text(commit), members };
      return { commit, welcome: enc({ t: "welcome", gid: text(groupId), epoch: g.epoch + 1, members, n: nonce }) };
    },
    async removeMembers(handle, groupId, identities) {
      const g = group(handle, groupId);
      if (g.staged) throw new FakeMlsError("pending_commit");
      const out = new Set(identities.map(text));
      const members = g.members.filter((m) => !out.has(m));
      const commit = enc({ t: "commit", gid: text(groupId), from: g.epoch, members, n: (nonce += 1) });
      g.staged = { commit: text(commit), members };
      return { commit };
    },
    async mergePendingCommit(handle, groupId, commit) {
      const g = group(handle, groupId);
      if (g.staged?.commit !== text(commit)) throw new FakeMlsError("no_pending_commit");
      g.members = g.staged.members;
      g.staged = null;
      g.epoch += 1;
      return BigInt(g.epoch);
    },
    async clearPendingCommit(handle, groupId, commit) {
      const g = group(handle, groupId);
      if (commit === null || g.staged?.commit === text(commit)) g.staged = null;
    },
    async joinFromWelcome(handle, welcome) {
      const d = device(handle);
      const w = dec(welcome);
      if (w.t !== "welcome" || !(w.members as string[]).includes(d.identity)) throw new FakeMlsError("invalid_welcome");
      const existing = d.groups.get(w.gid as string);
      if (existing?.members.includes(d.identity)) throw new FakeMlsError("group_exists");
      d.groups.set(w.gid as string, { epoch: w.epoch as number, members: w.members as string[], staged: null });
      return new TextEncoder().encode(w.gid as string);
    },
    async encrypt(handle, groupId, plaintext) {
      const d = device(handle);
      const g = group(handle, groupId);
      if (g.staged) throw new FakeMlsError("pending_commit");
      return enc({ t: "sealed", gid: text(groupId), epoch: g.epoch, from: forge.as ?? d.identity, body: Array.from(plaintext), n: (nonce += 1) });
    },
    async processMessage(handle, groupId, message): Promise<Processed> {
      const d = device(handle);
      if (failNext.code) {
        const code = failNext.code;
        failNext.code = null;
        throw new FakeMlsError(code);
      }
      const m = dec(message);
      // Each phone numbers its own messages, so a message is known by its bytes.
      const key = text(message);
      const kept = d.opened.get(key);
      if ((m.t === "sealed" || m.t === "commit") && kept?.gid === text(groupId)) return kept.processed;
      const g = group(handle, groupId);
      const none = new Uint8Array();
      if (m.gid !== text(groupId)) throw new FakeMlsError("invalid_message");
      if (m.t === "commit") {
        if (m.from !== g.epoch) throw new FakeMlsError("invalid_message");
        const own = g.staged?.commit === text(message);
        g.staged = null;
        g.members = m.members as string[];
        g.epoch += 1;
        let applied: Processed;
        if (!g.members.includes(d.identity)) {
          d.groups.delete(text(groupId));
          applied = { kind: "removed", epoch: BigInt(g.epoch), senderIdentity: none, plaintext: none };
        } else {
          applied = { kind: own ? "own" : "commit", epoch: BigInt(g.epoch), senderIdentity: none, plaintext: none };
        }
        d.opened.set(key, { gid: text(groupId), processed: applied });
        return applied;
      }
      if (m.t !== "sealed" || m.epoch !== g.epoch) throw new FakeMlsError("invalid_message");
      if (m.from === d.identity) return { kind: "own", epoch: BigInt(g.epoch), senderIdentity: none, plaintext: none };
      // A message's key is used once.
      if (d.used.has(key)) throw new FakeMlsError("invalid_message");
      d.used.add(key);
      const processed: Processed = {
        kind: "application",
        epoch: BigInt(g.epoch),
        senderIdentity: new TextEncoder().encode(m.from as string),
        plaintext: new Uint8Array(m.body as number[]),
      };
      d.opened.set(key, { gid: text(groupId), processed });
      return processed;
    },
    groupMembers: async (handle, groupId) => group(handle, groupId).members.map((m) => new TextEncoder().encode(m)),
    async forgetOpened(handle, groupId) {
      const d = device(handle);
      for (const [n, kept] of [...d.opened]) if (kept.gid === text(groupId)) d.opened.delete(n);
    },
    keyPackageIdentity: async (keyPackage) => new TextEncoder().encode(dec(keyPackage).kp as string),
    async saveState(name, bytes) {
      keychain.set(checkedStateName(name), bytes);
    },
    loadState: async (name) => keychain.get(checkedStateName(name)) ?? null,
    async deleteState(name) {
      keychain.delete(checkedStateName(name));
    },
    // Stands in for Argon2id and AES-256-GCM: a wrong key fails the tag, as it does in the library.
    async backupSeal(key, plaintext) {
      if (key.length === 0) throw new FakeMlsError("bad_request");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(key).digest(), iv);
      const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      return new Uint8Array(Buffer.concat([iv, body, cipher.getAuthTag()]));
    },
    async backupOpen(key, sealed) {
      const bytes = Buffer.from(sealed);
      try {
        const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(key).digest(), bytes.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(bytes.subarray(bytes.length - 16));
        return new Uint8Array(Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]));
      } catch {
        throw new FakeMlsError("wrong_key");
      }
    },
  };
  return { mls, keychain, stores, forge, failNext, lastHandle: () => handles.length - 1 };
}

type Conversation = {
  id: string;
  kind: ConversationKind;
  createdBy: string | null;
  /** A direct message's or chat's people. A shared chat has none of its own: `readers` works them out. */
  members: Set<string>;
  groupId?: string;
  teamId?: string;
  eventId?: string;
  epoch: number;
  /** `notify`: the sender's phone marked the row worth a push. */
  rows: (ServerRow & { recipient: string | null; notify?: boolean })[];
  pending: PendingChange[];
  /** The messages a church admin removed. */
  removed: string[];
};

/** One church's Messages tables, shared by every phone in a test. */
export function fakeChurch(people: Record<string, { first: string; last: string }>) {
  const conversations = new Map<string, Conversation>();
  const devices = new Map<string, { profileId: string; key: Uint8Array; packages: Uint8Array[]; signedOutAt?: string | null }>();
  const topics = new Map<string, Set<(conversationId: string) => void>>();
  let ids = 0;
  const calls: string[] = [];
  const newId = () => `c0000000-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`;
  /** Each group and team, its chat switch, and who is in it: a leader or a team lead is `true`. */
  const groups = new Map<string, { name: string; chat: boolean; members: Map<string, boolean> }>();
  const teams = new Map<string, { name: string; groupId: string; chat: boolean; members: Map<string, boolean> }>();
  /**
   * Each event with a chat, whether it is on, who is in it (a host is `true`, anyone Going or Maybe `false`),
   * and the chat's newest row when each person last came into it.
   */
  const events = new Map<string, { title: string; groupId: string; chat: boolean; closesAt: string; members: Map<string, boolean>; since: Map<string, number> }>();

  /** Who can read the conversation now, as the server works it out on every call. */
  function readers(c: Conversation): Set<string> {
    if (c.kind === "group") {
      const g = groups.get(c.groupId!);
      return new Set(g?.chat ? g.members.keys() : []);
    }
    if (c.kind === "team") {
      const t = teams.get(c.teamId!);
      return new Set(t?.chat ? t.members.keys() : []);
    }
    if (c.kind === "event") {
      const e = events.get(c.eventId!);
      return new Set(e?.chat ? e.members.keys() : []);
    }
    return c.members;
  }

  /** An event's chat past its close takes no row, by the server's own clock. */
  const closed = (c: Conversation) => c.kind === "event" && serverClock.now.getTime() >= Date.parse(events.get(c.eventId!)!.closesAt);

  const chatOf = (kind: "group" | "team" | "event", id: string) =>
    [...conversations.values()].find((c) => c.kind === kind && { group: c.groupId, team: c.teamId, event: c.eventId }[kind] === id)!;

  /** A membership row added or deleted: queued for a commit once the chat has had its first. */
  function moved(kind: "group" | "team" | "event", id: string, change: "add" | "remove", profileId: string) {
    const c = chatOf(kind, id);
    if (c.epoch === 0) return;
    // As an event's list is reconciled: an add nobody has acted on yet is taken back when the person leaves.
    const waiting = kind === "event" && change === "remove" ? c.pending.findIndex((p) => p.change === "add" && p.profileId === profileId && !p.deviceId) : -1;
    if (waiting >= 0) c.pending.splice(waiting, 1);
    else c.pending.push({ id: newId(), change, profileId, deviceId: null });
  }

  /** Makes a group with its chat; `members` maps each person to whether they lead it. Returns the chat's id. */
  function addGroup(id: string, name: string, members: Record<string, boolean>): string {
    groups.set(id, { name, chat: true, members: new Map(Object.entries(members)) });
    const conversation = newId();
    conversations.set(conversation, { id: conversation, kind: "group", createdBy: null, members: new Set(), groupId: id, epoch: 0, rows: [], pending: [], removed: [] });
    return conversation;
  }

  function addTeam(id: string, name: string, groupId: string, members: Record<string, boolean>): string {
    teams.set(id, { name, groupId, chat: true, members: new Map(Object.entries(members)) });
    const conversation = newId();
    conversations.set(conversation, { id: conversation, kind: "team", createdBy: null, members: new Set(), teamId: id, epoch: 0, rows: [], pending: [], removed: [] });
    return conversation;
  }

  function joinGroup(id: string, profileId: string, leads = false) {
    const had = groups.get(id)!.members.has(profileId);
    groups.get(id)!.members.set(profileId, leads);
    if (!had) moved("group", id, "add", profileId);
  }

  function leaveGroup(id: string, profileId: string) {
    if (groups.get(id)!.members.delete(profileId)) moved("group", id, "remove", profileId);
  }

  function joinTeam(id: string, profileId: string, leads = false) {
    const had = teams.get(id)!.members.has(profileId);
    teams.get(id)!.members.set(profileId, leads);
    if (!had) moved("team", id, "add", profileId);
  }

  function leaveTeam(id: string, profileId: string) {
    if (teams.get(id)!.members.delete(profileId)) moved("team", id, "remove", profileId);
  }

  /** Makes an event with its chat on; `members` maps each person in it to whether they host it. Returns the chat's id. */
  function addEvent(id: string, title: string, groupId: string, members: Record<string, boolean>, closesAt: string): string {
    events.set(id, { title, groupId, chat: true, closesAt, members: new Map(Object.entries(members)), since: new Map() });
    const conversation = newId();
    conversations.set(conversation, { id: conversation, kind: "event", createdBy: null, members: new Set(), eventId: id, epoch: 0, rows: [], pending: [], removed: [] });
    return conversation;
  }

  function joinEvent(id: string, profileId: string, hosts = false) {
    const had = events.get(id)!.members.has(profileId);
    events.get(id)!.members.set(profileId, hosts);
    if (had) return;
    events.get(id)!.since.set(profileId, chatOf("event", id).rows.at(-1)?.seq ?? 0);
    moved("event", id, "add", profileId);
  }

  function leaveEvent(id: string, profileId: string) {
    if (events.get(id)!.members.delete(profileId)) moved("event", id, "remove", profileId);
  }

  /** Deletes the event, and its chat with it. */
  function deleteEvent(id: string) {
    conversations.delete(chatOf("event", id).id);
    events.delete(id);
  }

  function tell(c: Conversation) {
    for (const member of readers(c)) for (const listener of topics.get(member) ?? []) listener(c.id);
  }

  function store(c: Conversation, row: Omit<ServerRow, "seq" | "at"> & { recipient: string | null; notify?: boolean }): number {
    const seq = (c.rows[c.rows.length - 1]?.seq ?? 0) + 1;
    c.rows.push({ ...row, seq, at: new Date(Date.UTC(2026, 11, 16, 12, 0, seq)).toISOString() });
    return seq;
  }

  /** The server as one signed-in member's phone reaches it. `online.value = false` drops every call. */
  /** `<conversation>:<person>` for each mute saved. In a shared chat this is also whether the person has a row of their own. */
  const mutes = new Map<string, boolean>();
  /** Each person's stored backup, as the server holds it: sealed bytes only. */
  const backups = new Map<string, Uint8Array>();
  /** The id of the key each stored backup is sealed with. */
  const backupKeys = new Map<string, string>();
  /** Each stored backup's key, sealed for each passkey that opens it. */
  const backupPasskeys = new Map<string, SealedKey[]>();
  /** When each person's phone fetched their backup, for the five-an-hour limit. */
  const backupTries = new Map<string, number[]>();
  /** The server's clock, for that limit. */
  const serverClock = { now: new Date(Date.UTC(2026, 11, 16, 12, 0, 0)) };

  function serverFor(profileId: string) {
    const online = { value: true };
    /** Whom the phone's session is for; another person's sign-in moves it. */
    const signedInAs: { value: string | null } = { value: profileId };
    /** Stores what was sent and then loses the answer, once. */
    const loseNextAnswer = { value: false };
    /** While set, the server answers a backup sealed with a new key with a no. */
    const refuseBackups = { value: false };
    /** While set, a backup sealed with a new key never reaches the server, and no answer comes. */
    const loseBackups = { value: false };
    /** While set, a send waits for it before the server answers, as on a slow connection. */
    const hold: { value: Promise<void> | null } = { value: null };
    /** While set, the read of who leads a group or team fails. */
    const rolesUnreadable = { value: false };
    const mine = (c: Conversation | undefined): c is Conversation => !!c && readers(c).has(profileId);
    /** While set, the read of the event chats' names and closing times fails. */
    const eventsUnreadable = { value: false };
    const eventOf = (c: Conversation): ChatEvent | null => {
      const e = eventsUnreadable.value ? undefined : events.get(c.eventId ?? "");
      return e ? { id: c.eventId!, title: e.title, group: groups.get(e.groupId)?.name ?? "", closesAt: e.closesAt, since: e.since.get(profileId) ?? 0 } : null;
    };
    const server: MessagesServer = {
      async storedBackup(_orgId, owner) {
        if (!online.value || owner !== profileId) return null;
        const keyId = backupKeys.get(owner);
        return keyId ? { keyId, passkeys: [...(backupPasskeys.get(owner) ?? [])] } : "none";
      },
      async saveBackup(_orgId, owner, keyId, sealed) {
        if (!online.value || owner !== profileId) return "failed";
        if (backupKeys.get(owner) !== keyId) return "replaced";
        backups.set(owner, sealed.slice());
        return "saved";
      },
      async replaceBackup(_orgId, owner, keyId, sealed, passkeys, over, asked) {
        if (!online.value || loseBackups.value) return "unknown";
        if (refuseBackups.value || owner !== profileId) return "refused";
        const there = backupKeys.get(owner);
        if (there && there !== keyId && !over.includes(there)) return "changed";
        if (asked && there && there !== keyId && (backupPasskeys.get(owner) ?? []).some((one) => !asked.includes(one.id))) return "changed";
        backups.set(owner, sealed.slice());
        backupKeys.set(owner, keyId);
        backupPasskeys.set(owner, passkeys);
        if (loseNextAnswer.value) {
          loseNextAnswer.value = false;
          return "unknown";
        }
        return "saved";
      },
      async savePasskey(_orgId, owner, keyId, passkey) {
        if (!online.value || owner !== profileId || backupKeys.get(owner) !== keyId) return false;
        backupPasskeys.set(owner, [...(backupPasskeys.get(owner) ?? []).filter((one) => one.id !== passkey.id), passkey]);
        return true;
      },
      async fetchBackup() {
        if (!online.value) return null;
        const sealed = backups.get(profileId);
        if (!sealed) return "none";
        const now = serverClock.now.getTime();
        const tries = (backupTries.get(profileId) ?? []).filter((at) => at > now - 3_600_000);
        backupTries.set(profileId, tries);
        if (tries.length >= 5) return { waitUntil: new Date(tries[0] + 3_600_000).toISOString() };
        tries.push(now);
        return { sealed: sealed.slice(), keyId: backupKeys.get(profileId)! };
      },
      async deleteBackup(_orgId, owner, keyIds) {
        if (!online.value || owner !== profileId) return null;
        const there = backupKeys.get(owner);
        if (there && !keyIds.includes(there)) return "another";
        backups.delete(owner);
        backupKeys.delete(owner);
        backupPasskeys.delete(owner);
        return "gone";
      },
      enabled: async () => online.value,
      async list() {
        if (!online.value) return null;
        return [...conversations.values()].filter(mine).map(
          (c): Listed => ({
            id: c.id,
            kind: c.kind,
            epoch: c.epoch,
            lastSeq: c.rows[c.rows.length - 1]?.seq ?? 0,
            createdBy: c.createdBy,
            groupId: c.groupId ?? null,
            teamId: c.teamId ?? null,
            event: eventOf(c),
          }),
        );
      },
      async chatEvent(id) {
        const c = conversations.get(id);
        return online.value && mine(c) && c.kind === "event" ? eventOf(c) : null;
      },
      async people(_org, { id, kind, groupId, teamId }) {
        if (online.value) calls.push(`people:${id}`);
        if (!online.value) return null;
        // The membership tables answer whether the chat is on or off; a chat's own people need a reader.
        if (kind === "group") return [...(groups.get(groupId!)?.members.keys() ?? [])];
        if (kind === "team") return [...(teams.get(teamId!)?.members.keys() ?? [])];
        const c = conversations.get(id);
        return mine(c) ? [...readers(c)] : null;
      },
      async titles(_org, groupIds, teamIds) {
        if (!online.value) return null;
        const found: ChatTitles = { groups: new Map(), teams: new Map() };
        for (const id of teamIds) {
          const t = teams.get(id);
          if (t) found.teams.set(id, { name: t.name, groupId: t.groupId });
        }
        for (const id of [...groupIds, ...[...found.teams.values()].map((t) => t.groupId)]) {
          const g = groups.get(id);
          if (g) found.groups.set(id, g.name);
        }
        return found;
      },
      async removers(_org, { id, kind, groupId, teamId }, profileIds) {
        if (!online.value || rolesUnreadable.value) return null;
        calls.push("removers");
        if (kind === "event") {
          const c = conversations.get(id);
          return mine(c) ? new Set(profileIds.filter((p) => events.get(c.eventId!)!.members.get(p) === true)) : null;
        }
        const members = kind === "group" ? groups.get(groupId!)?.members : kind === "team" ? teams.get(teamId!)?.members : undefined;
        return new Set(profileIds.filter((id) => members?.get(id) === true));
      },
      async member(_org, { id, kind, groupId, teamId }, person) {
        if (!online.value) return null;
        if (kind === "event") return events.get(conversations.get(id)?.eventId ?? "")?.members.has(profileId) ?? false;
        const members = kind === "group" ? groups.get(groupId!)?.members : kind === "team" ? teams.get(teamId!)?.members : undefined;
        return members?.has(person) ?? false;
      },
      async startDirect(other) {
        if (!online.value || !people[other]) return null;
        const existing = [...conversations.values()].find((c) => c.kind === "direct" && c.members.has(other) && c.members.has(profileId));
        if (existing) return existing.id;
        const id = newId();
        conversations.set(id, { id, kind: "direct", createdBy: profileId, members: new Set([profileId, other]), epoch: 0, rows: [], pending: [], removed: [] });
        return id;
      },
      async startChat(memberIds) {
        if (!online.value) return null;
        const id = newId();
        conversations.set(id, { id, kind: "chat", createdBy: profileId, members: new Set([profileId, ...memberIds]), epoch: 0, rows: [], pending: [], removed: [] });
        return id;
      },
      async leave(id) {
        const c = conversations.get(id);
        if (!online.value || !mine(c)) return false;
        c.members.delete(profileId);
        if (c.epoch > 0) c.pending.push({ id: newId(), change: "remove", profileId, deviceId: null });
        return true;
      },
      async muted(id) {
        const c = conversations.get(id);
        if (!online.value || !mine(c)) throw new ReadError("muted");
        return mutes.get(`${id}:${profileId}`) ?? false;
      },
      async setMuted(id, _profileId, muted, own = false) {
        const c = conversations.get(id);
        if (!online.value || !mine(c)) return false;
        const key = `${id}:${profileId}`;
        // An update alone matches no row for someone who has none yet.
        if (!own && !c.members.has(profileId) && !mutes.has(key)) return false;
        mutes.set(key, muted);
        return true;
      },
      async registerDevice(deviceId, key) {
        if (!online.value) return false;
        calls.push("device_register");
        const known = devices.get(deviceId);
        if (known?.profileId === profileId) known.signedOutAt = null;
        if (known) return known.profileId === profileId;
        devices.set(deviceId, { profileId, key, packages: [] });
        for (const c of conversations.values()) {
          if (readers(c).has(profileId) && c.epoch > 0) c.pending.push({ id: newId(), change: "add", profileId, deviceId });
        }
        return true;
      },
      signedInAs: async () => signedInAs.value,
      async setSignedOut(deviceId, lockedAt) {
        const d = devices.get(deviceId);
        if (!online.value || d?.profileId !== profileId) return false;
        d.signedOutAt = lockedAt;
        return true;
      },
      async removeDevice(deviceId) {
        if (!online.value) return false;
        if (devices.get(deviceId)?.profileId !== profileId) return true;
        devices.delete(deviceId);
        for (const c of conversations.values()) for (const r of c.rows) if (r.senderDeviceId === deviceId) r.senderDeviceId = null;
        for (const c of conversations.values()) {
          if (readers(c).has(profileId) && c.epoch > 0) c.pending.push({ id: newId(), change: "remove", profileId, deviceId });
        }
        return true;
      },
      async uploadKeyPackages(deviceId, keyPackages) {
        const d = devices.get(deviceId);
        if (!online.value || d?.profileId !== profileId) return false;
        d.packages.push(...keyPackages);
        return true;
      },
      async keyPackagesRemaining(deviceId) {
        return online.value ? (devices.get(deviceId)?.packages.length ?? 0) : null;
      },
      async ownDeviceIds() {
        return online.value ? [...devices].filter(([, d]) => d.profileId === profileId).map(([id]) => id) : null;
      },
      async claim(id, person, deviceId) {
        const c = conversations.get(id);
        if (!online.value || !mine(c) || closed(c) || !readers(c).has(person)) return null;
        calls.push("key_packages_claim");
        const out: Claimed[] = [];
        for (const [dId, d] of devices) {
          if (d.profileId !== person || (deviceId && dId !== deviceId)) continue;
          const keyPackage = d.packages.shift();
          if (keyPackage) out.push({ deviceId: dId, keyPackage });
        }
        return out;
      },
      async send(id, deviceId, epoch, ciphertext, rowId, notify): Promise<Stored> {
        if (hold.value) await hold.value;
        const c = conversations.get(id);
        if (!online.value) return { ok: false, why: "failed" };
        if (!mine(c) || closed(c) || devices.get(deviceId)?.profileId !== profileId) return { ok: false, why: "refused" };
        const existing = rowId ? c.rows.find((r) => r.id === rowId) : undefined;
        if (existing) return { ok: true, seq: existing.seq };
        if (epoch !== c.epoch) return { ok: false, why: "epoch" };
        const seq = store(c, { id: rowId ?? newId(), senderDeviceId: deviceId, type: "application", epoch, bytes: ciphertext, recipient: null, notify: notify === true });
        tell(c);
        if (loseNextAnswer.value) {
          loseNextAnswer.value = false;
          return { ok: false, why: "failed" };
        }
        return { ok: true, seq };
      },
      async commit(id, deviceId, epoch, commit, welcomeDeviceIds, welcome, settles): Promise<Stored> {
        const c = conversations.get(id);
        if (!online.value) return { ok: false, why: "failed" };
        if (!mine(c) || closed(c) || devices.get(deviceId)?.profileId !== profileId) return { ok: false, why: "refused" };
        if (epoch !== c.epoch) return { ok: false, why: "epoch" };
        const seq = store(c, { id: newId(), senderDeviceId: deviceId, type: "commit", epoch, bytes: commit, recipient: null });
        for (const to of welcomeDeviceIds) {
          store(c, { id: newId(), senderDeviceId: deviceId, type: "welcome", epoch: epoch + 1, bytes: welcome!, recipient: to });
        }
        if (c.epoch === 0) {
          for (const [dId, d] of devices) {
            if (dId !== deviceId && !welcomeDeviceIds.includes(dId) && readers(c).has(d.profileId)) {
              c.pending.push({ id: newId(), change: "add", profileId: d.profileId, deviceId: dId });
            }
          }
        }
        c.epoch = epoch + 1;
        c.pending = c.pending.filter((p) => !settles.includes(p.id));
        tell(c);
        if (loseNextAnswer.value) {
          loseNextAnswer.value = false;
          return { ok: false, why: "failed" };
        }
        return { ok: true, seq };
      },
      async fetch(id, deviceId, afterSeq, limit) {
        const c = conversations.get(id);
        if (!online.value || !mine(c)) return null;
        calls.push(`fetch:${id}`);
        // Copies, as off the wire: a change the server makes later doesn't reach rows already fetched.
        return c.rows
          .filter((r) => r.seq > afterSeq && (r.type !== "welcome" || r.recipient === deviceId))
          .slice(0, limit)
          .map((r) => ({ ...r }));
      },
      async pendingChanges(_org, id) {
        const c = conversations.get(id);
        return online.value && mine(c) ? [...c.pending] : null;
      },
      async pendingIn(_org, ids) {
        if (!online.value) return null;
        calls.push("pending_in");
        return new Set(ids.filter((id) => (conversations.get(id)?.pending.length ?? 0) > 0));
      },
      async removals(_org, ids) {
        if (!online.value) return null;
        const found = new Map<string, string[]>();
        for (const id of ids) {
          const c = conversations.get(id);
          if (mine(c) && c.removed.length > 0) found.set(id, [...c.removed]);
        }
        return found;
      },
      async conversationDevices(id) {
        const c = conversations.get(id);
        if (!online.value) return null;
        calls.push("conversation_devices");
        const found = new Map<string, string>();
        if (!mine(c)) return found;
        const sent = new Set(c.rows.filter((r) => r.type !== "welcome").map((r) => r.senderDeviceId));
        for (const [dId, d] of devices) if (readers(c).has(d.profileId) || sent.has(dId)) found.set(dId, d.profileId);
        return found;
      },
      async profiles(_org, wanted) {
        if (!online.value) return null;
        calls.push("profiles");
        const found = new Map<string, ChatPerson>();
        for (const id of wanted) {
          const p = people[id];
          if (p) found.set(id, { id, name: `${p.first} ${p.last}`, firstName: p.first, photo: null, deleted: false });
        }
        return found;
      },
      async messageable() {
        return online.value
          ? Object.entries(people)
              .filter(([id]) => id !== profileId)
              .map(([id, p]) => ({ id, name: `${p.first} ${p.last}`, firstName: p.first, photo: null, deleted: false }))
          : null;
      },
      subscribe(topic, onRows) {
        const listeners = topics.get(topic) ?? new Set();
        topics.set(topic, listeners);
        listeners.add(onRows);
        return () => listeners.delete(onRows);
      },
    };
    return { server, online, loseNextAnswer, refuseBackups, loseBackups, hold, signedInAs, rolesUnreadable, eventsUnreadable };
  }

  /** What the server does when a church admin removes a message: lists it, and tells each reader. */
  const churchRemoves = (conversationId: string, messageId: string, told = true) => {
    const c = conversations.get(conversationId)!;
    c.removed.push(messageId);
    if (told) tell(c);
  };
  /** The message-photos bucket: each file's bytes and who uploaded it. */
  const bucket = new Map<string, { bytes: Uint8Array; owner: string }>();

  /** The bucket as one member reaches it, checked as its storage policies check it. */
  function storageFor(profileId: string, orgId: string, online: { value: boolean }): PhotoStorage {
    const inConversation = (key: string) => {
      const [org, kind, conversationId, file, ...rest] = key.split("/");
      return org === orgId && kind === "messages" && !!file && rest.length === 0 && !!conversations.get(conversationId) && readers(conversations.get(conversationId)!).has(profileId);
    };
    return {
      async upload(key, sealed) {
        if (!online.value || !inConversation(key) || closed(conversations.get(key.split("/")[2])!)) return "failed";
        if (bucket.has(key)) return "exists";
        bucket.set(key, { bytes: sealed.slice(), owner: profileId });
        return "ok";
      },
      async download(key) {
        return online.value && inConversation(key) ? (bucket.get(key)?.bytes.slice() ?? null) : null;
      },
      async remove(keys) {
        if (!online.value) return false;
        for (const key of keys) if (bucket.get(key)?.owner === profileId && key.startsWith(`${orgId}/messages/`)) bucket.delete(key);
        return true;
      },
    };
  }

  return {
    conversations,
    devices,
    topics,
    calls,
    people,
    bucket,
    groups,
    teams,
    events,
    addGroup,
    addTeam,
    joinGroup,
    leaveGroup,
    joinTeam,
    leaveTeam,
    addEvent,
    joinEvent,
    leaveEvent,
    deleteEvent,
    backups,
    backupKeys,
    backupPasskeys,
    serverClock,
    serverFor,
    storageFor,
    churchRemoves,
    deleteAccount: (id: string) => delete people[id],
    /** Gives someone a name the readers can see, as a hidden person joining a shared group does. */
    setName: (id: string, first: string, last: string) => (people[id] = { first, last }),
  };
}

/** AES-256-GCM through node's crypto, standing in for expo-crypto: nonce, ciphertext and tag together. */
export const nodePhotoCrypto: PhotoCrypto = {
  newKey: async () => randomBytes(32).toString("base64"),
  async seal(plain, key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return new Uint8Array(Buffer.concat([iv, body, cipher.getAuthTag()]));
  },
  async open(sealed, key) {
    const bytes = Buffer.from(sealed);
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), bytes.subarray(0, 12), {
      authTagLength: 16,
    });
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return new Uint8Array(Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]));
  },
};

/**
 * Files by uri. Those in the messages folder live in the folder's map, base64, so removing a
 * folder removes them; anything else, such as a picked photo, lives here.
 */
export function memoryDisk(folder: ReturnType<typeof memoryFolder>): PhotoDisk & { outside: Map<string, Uint8Array> } {
  const outside = new Map<string, Uint8Array>();
  const inside = (uri: string) => {
    const prefix = `file://${folder.root()}/`;
    return uri.startsWith(prefix) ? uri.slice(prefix.length) : null;
  };
  return {
    outside,
    async read(uri) {
      const rel = inside(uri);
      const held = rel ? folder.files.get(rel) : undefined;
      const bytes = rel ? (held === undefined ? undefined : new Uint8Array(Buffer.from(held, "base64"))) : outside.get(uri);
      if (!bytes) throw new Error("no such file");
      return bytes;
    },
    async write(uri, bytes) {
      const rel = inside(uri);
      if (rel) folder.files.set(rel, Buffer.from(bytes).toString("base64"));
      else outside.set(uri, bytes);
    },
    exists: async (uri) => {
      const rel = inside(uri);
      return rel ? folder.files.has(rel) : outside.has(uri);
    },
    async remove(uri) {
      const rel = inside(uri);
      if (rel) folder.files.delete(rel);
      else outside.delete(uri);
    },
  };
}

export type Church = ReturnType<typeof fakeChurch>;

const sessionIdOf = (seed: number, n: number) => `${String(seed).padStart(8, "0")}-0000-4000-9000-${String(n).padStart(12, "0")}`;

/** One phone: its own MLS module, keychain and folder, signed in as one member. */
export function phone(church: Church, profileId: string, seed: number) {
  const folder = memoryFolder();
  const { mls, keychain, stores, forge, failNext, lastHandle } = fakeMls((path) => folder.files.set(path.slice(folder.root().length + 1), "(encrypted store)"));
  // Removing a person's folder removes the store file in it, as it does on the phone.
  const removeFiles = folder.remove;
  folder.remove = async (path) => {
    await removeFiles(path);
    for (const key of [...stores.keys()]) if (key.startsWith(`${folder.root()}/${path}/`)) stores.delete(key);
  };
  const { server, online, loseNextAnswer, refuseBackups, loseBackups, hold, signedInAs, rolesUnreadable, eventsUnreadable } = church.serverFor(profileId);
  const disk = memoryDisk(folder);
  const lock = fakeLock(folder, stores);
  /** The sign-in in this phone's keychain. */
  const saved: { value: SavedSession } = { value: { userId: profileId, sessionId: sessionIdOf(seed, 1) } };
  let signIns = 1;
  /** What the server says of a sign-in that is asked about, and whom it was asked about. */
  const signIn: { answer: SignInAnswer; asked: [string, string | null][] } = { answer: "ended", asked: [] };
  // An app restart drops the old process's live subscriptions, retries and foreground listeners.
  const subscriptions = new Set<() => void>();
  const subscribe = server.subscribe;
  server.subscribe = (...args) => {
    const stop = subscribe(...args);
    const tracked = () => {
      subscriptions.delete(tracked);
      stop();
    };
    subscriptions.add(tracked);
    return tracked;
  };
  let ids = 0;
  let active = true;
  const listeners = new Set<(active: boolean) => void>();
  const foreground: Foreground = {
    active: () => active,
    listen(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
  const clock = { now: new Date(Date.UTC(2026, 11, 16, 12, 0, 0)) };
  const timers: { run: () => void; at: number }[] = [];
  const viewer = {
    userId: profileId,
    orgId: "0f000000-0000-4000-8000-000000000001",
    role: "member",
    setupCompleted: true,
    firstName: church.people[profileId]?.first ?? null,
    preferredName: null,
    lastName: church.people[profileId]?.last ?? null,
    suffix: null,
    timeZone: "America/New_York",
    churchName: "Sample Church",
  } as Viewer;
  /** What this phone makes and uses passkeys with; null in a build without the module. */
  const passkeys: { value: Passkeys | null } = { value: null };
  /** What the notification extension is told; null in a build without it. */
  const share: { value: MessageShare | null } = { value: null };
  /** What the phone shows, as its Notification Center does. */
  const shown: { value: string[] } = { value: [] };
  const storage = church.storageFor(profileId, viewer.orgId, online);
  const start = () =>
    createMessages({
      server,
      mls,
      folder,
      photos: { crypto: nodePhotoCrypto, disk, storage },
      passkeys: passkeys.value,
      ...(share.value && { share: share.value }),
      dismissNotifications: async () => void (shown.value = []),
      lock: lock.native,
      saved: async () => saved.value,
      signInState: async (...about) => {
        signIn.asked.push(about);
        return signIn.answer;
      },
      url: "https://two42.test",
      foreground,
      newId: () => `${String(seed).padStart(8, "0")}-0000-4000-8000-${String((ids += 1)).padStart(12, "0")}`,
      now: () => clock.now,
      later: (run, ms) => {
        const timer = { run, at: clock.now.getTime() + ms };
        timers.push(timer);
        return () => {
          const at = timers.indexOf(timer);
          if (at >= 0) timers.splice(at, 1);
        };
      },
    });
  return {
    viewer,
    mls,
    forge,
    failNext,
    lastHandle,
    rolesUnreadable,
    eventsUnreadable,
    server,
    keychain,
    stores,
    folder,
    disk,
    online,
    loseNextAnswer,
    refuseBackups,
    loseBackups,
    passkeys,
    share,
    shown,
    signedInAs,
    lock,
    saved,
    signIn,
    /** The saved sign-in goes from the phone, as when a person signs out or their sign-in ends on its own. */
    signedOut() {
      saved.value = "none";
      signedInAs.value = null;
    },
    /** A new sign-in on this phone, by this phone's person unless told otherwise. */
    signsIn(as = profileId) {
      saved.value = { userId: as, sessionId: sessionIdOf(seed, (signIns += 1)) };
      signedInAs.value = as;
    },
    hold,
    clock,
    /** A new app process on the same phone: the folder, keychain and MLS store stay. */
    restart() {
      for (const d of stores.values()) d.open = false;
      timers.length = 0;
      listeners.clear();
      for (const stop of [...subscriptions]) stop();
      return start();
    },
    start,
    setActive(next: boolean) {
      active = next;
      for (const listener of listeners) listener(next);
    },
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
      for (const timer of [...timers]) {
        // A timer an earlier one cancelled is no longer scheduled.
        const at = timers.indexOf(timer);
        if (at >= 0 && timer.at <= clock.now.getTime()) {
          timers.splice(at, 1);
          timer.run();
        }
      }
    },
  };
}

/** The parts of a phone's lock a `createMessages` made by hand needs, for someone who stays signed in. */
export function lockDeps(folder: ReturnType<typeof memoryFolder>, stores: Map<string, { open: boolean }>, saved: () => SavedSession) {
  return { lock: fakeLock(folder, stores).native, saved: async () => saved(), signInState: async () => "unclear" as const, dismissNotifications: async () => {}, url: "https://two42.test" };
}

/** Lets every queued step of every phone finish. */
export async function settled(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
}
