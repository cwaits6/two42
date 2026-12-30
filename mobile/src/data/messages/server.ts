import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";
import { byLastName } from "@/shared/coHosts";
import { fetchAll } from "@/shared/fetchAll";
import { displayName } from "@/shared/names";

import { ReadError } from "../backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "../hiddenPeople";
import type { SealedKey } from "./backup";
import { fromBytea, toBytea } from "./identity";
import type { ChatPerson, ConversationKind } from "./types";

/** The route every Messages log line carries. Nothing of a message is ever logged: an error gives up its code only. */
export const MESSAGES_ROUTE = "/g/[groupId]/messages";

export type ServerRow = {
  id: string;
  seq: number;
  senderDeviceId: string | null;
  type: "application" | "commit" | "welcome" | "proposal";
  /** The epoch the row was made in; for a welcome, the epoch it joins. */
  epoch: number;
  bytes: Uint8Array;
  at: string;
};

export type Listed = {
  id: string;
  kind: ConversationKind;
  epoch: number;
  lastSeq: number;
  createdBy: string | null;
  /** The group whose chat this is; null for every other kind. */
  groupId: string | null;
  /** The team whose chat this is; null for every other kind. */
  teamId: string | null;
  /** The event whose chat this is, null when it couldn't be read; absent for every other kind. */
  event?: ChatEvent | null;
};

/**
 * `closesAt`: from then on the server takes nothing more in the event's chat.
 * `since`: the newest row stored before the signed-in person last came into it.
 */
export type ChatEvent = { id: string; title: string; group: string; closesAt: string; since: number };

/** What says whose a conversation's people are. */
export type Scope = Pick<Listed, "id" | "kind" | "groupId" | "teamId">;

/** The names a group's chat and a team's chat are titled with. */
export type ChatTitles = { groups: Map<string, string>; teams: Map<string, { name: string; groupId: string }> };

export type PendingChange = { id: string; change: "add" | "remove"; profileId: string; deviceId: string | null };

/**
 * `epoch`: the conversation moved on, so catch up and make it again.
 * `refused`: the server will not take it from this person or device now.
 * `invalid`: the server will never take this request, whatever changes.
 * `failed`: no answer, or one that says nothing; the same call can be made again.
 */
export type Stored = { ok: true; seq: number } | { ok: false; why: "epoch" | "refused" | "invalid" | "failed" };

export type Claimed = { deviceId: string; keyPackage: Uint8Array };

/** Everything Messages asks of the server. Each call runs as the signed-in member. */
export type MessagesServer = {
  /** Throws ReadError, so a failed read is never taken for Messages being off. */
  enabled(orgId: string): Promise<boolean>;
  list(orgId: string): Promise<Listed[] | null>;
  /** Everyone in the conversation: the group's members, the team's, or the people the server lists for the other kinds. */
  people(orgId: string, conversation: Scope): Promise<string[] | null>;
  /** The event whose chat this is; null when it couldn't be read, or the person isn't in it. */
  chatEvent(conversationId: string): Promise<ChatEvent | null>;
  titles(orgId: string, groupIds: string[], teamIds: string[]): Promise<ChatTitles | null>;
  /**
   * Which of these people may remove anyone's message in the conversation now: the group's
   * leaders, the team's leads, the event's hosts. Null when it couldn't be read, which is never a no.
   */
  removers(orgId: string, conversation: Scope, profileIds: string[]): Promise<Set<string> | null>;
  /**
   * Whether the person still belongs in the group's, team's or event's chat, switched off or not; null
   * when it couldn't be read. An event's chat answers only for the signed-in person.
   */
  member(orgId: string, conversation: Scope, profileId: string): Promise<boolean | null>;
  startDirect(otherId: string): Promise<string | null>;
  startChat(memberIds: string[]): Promise<string | null>;
  leave(conversationId: string): Promise<boolean>;
  /** The person's own mute of the conversation; null when it couldn't be read. */
  muted(conversationId: string, profileId: string): Promise<boolean | null>;
  /** `own`: a shared chat, where the person's row may not exist yet and is theirs to make. */
  setMuted(conversationId: string, profileId: string, muted: boolean, own?: boolean): Promise<boolean>;
  registerDevice(deviceId: string, credentialKey: Uint8Array): Promise<boolean>;
  /** False only when the server may still hold the device; one it has no record of is removed. */
  removeDevice(deviceId: string): Promise<boolean>;
  /** Notes when the person signed out by hand on this device and its messages were locked, or with null that it is in use again. */
  setSignedOut(deviceId: string, lockedAt: string | null): Promise<boolean>;
  /** The person the client's session is for now; null when signed out. */
  signedInAs(): Promise<string | null>;
  uploadKeyPackages(deviceId: string, keyPackages: Uint8Array[]): Promise<boolean>;
  keyPackagesRemaining(deviceId: string): Promise<number | null>;
  ownDeviceIds(orgId: string, profileId: string): Promise<string[] | null>;
  claim(conversationId: string, profileId: string, deviceId?: string): Promise<Claimed[] | null>;
  /** `notify` asks for a push to the conversation's other readers. */
  send(conversationId: string, deviceId: string, epoch: number, ciphertext: Uint8Array, id: string | null, notify?: boolean): Promise<Stored>;
  commit(
    conversationId: string,
    deviceId: string,
    epoch: number,
    commit: Uint8Array,
    welcomeDeviceIds: string[],
    welcome: Uint8Array | null,
    settles: string[],
  ): Promise<Stored>;
  fetch(conversationId: string, deviceId: string, afterSeq: number, limit: number): Promise<ServerRow[] | null>;
  pendingChanges(orgId: string, conversationId: string): Promise<PendingChange[] | null>;
  /** Which of the conversations have membership changes waiting for a commit, in one read. */
  pendingIn(orgId: string, conversationIds: string[]): Promise<Set<string> | null>;
  /**
   * The messages a church admin removed in each of the conversations, by conversation.
   * Read from the server's own table, which only its removal function writes; null when it couldn't be read.
   */
  removals(orgId: string, conversationIds: string[]): Promise<Map<string, string[]> | null>;
  /** The person each device in the conversation is registered to: its readers' devices, and every device that sent in it. */
  conversationDevices(conversationId: string): Promise<Map<string, string> | null>;
  /** The people with these ids the member may read; someone missing has no account any more. */
  profiles(orgId: string, ids: string[]): Promise<Map<string, ChatPerson> | null>;
  messageable(orgId: string, profileId: string): Promise<ChatPerson[] | null>;
  /**
   * Listens on the member's own topic. `onRows` gets the conversation that has new rows;
   * `onJoined` runs each time the channel joins or joins again. Returns the stop.
   */
  subscribe(profileId: string, onRows: (conversationId: string) => void, onJoined?: () => void): () => void;
  /** Which key the person's stored backup is sealed with, and that key sealed for their passkey if one opens it; null when it couldn't be read. */
  storedBackup(orgId: string, profileId: string): Promise<StoredBackup | "none" | null>;
  /**
   * Stores the sealed backup in place of the last one, only while that one is
   * sealed with the same key: `replaced` when another phone made a new key or
   * turned backup off since.
   */
  saveBackup(orgId: string, profileId: string, keyId: string, sealed: Uint8Array): Promise<"saved" | "replaced" | "failed">;
  /**
   * Stores a backup sealed with a new key when none is stored, or in place of one whose key id is in
   * `over`: `changed`, with nothing written, when any other is there, `refused` when the server said
   * no, `unknown` when no answer came, so the write may have been stored. `passkey` goes in the same
   * write; null leaves the backup with no passkey that opens it.
   */
  replaceBackup(
    orgId: string,
    profileId: string,
    keyId: string,
    sealed: Uint8Array,
    passkey: SealedKey | null,
    over: string[],
  ): Promise<"saved" | "changed" | "refused" | "unknown">;
  /** Writes the sealed key and its passkey's id beside a stored backup that `keyId` still names. False when nothing was written. */
  savePasskey(orgId: string, profileId: string, keyId: string, passkey: SealedKey): Promise<boolean>;
  /**
   * The sealed backup and its key's id, counted by the server as a try;
   * `waitUntil` after five tries in an hour; `none` when nothing is stored;
   * null when it couldn't be read.
   */
  fetchBackup(): Promise<{ sealed: Uint8Array; keyId: string } | { waitUntil: string } | "none" | null>;
  /**
   * Deletes the stored backup only while its key id is in `keyIds`: `gone` when none is left,
   * `another` when one under any other key id is stored and stays, null when it couldn't be told.
   */
  deleteBackup(orgId: string, profileId: string, keyIds: string[]): Promise<"gone" | "another" | null>;
};

export type StoredBackup = { keyId: string; passkey: SealedKey | null };

type Failure = { code?: string } | null;

const SEND_TIMEOUT_MS = 15_000;

/** Runs a request that gives up after `SEND_TIMEOUT_MS`, so sign-out and the backup queue behind it never wait forever. */
async function bounded<T>(request: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** A Postgres or PostgREST code: the server answered and refused. Anything else may have been stored. */
const ANSWERED = /^([0-9A-Z]{5}|PGRST\d+)$/;
/** An insert that found a row already there. */
const TAKEN = "23505";

/** Below the API's row cap, so a page that comes back full is known to be one. */
const PENDING_ROWS = 500;

const REFUSALS = new Set(["MS001", "MS003", "MS006"]);
// Raised for what the request holds, or for the devices it names once its epoch is found current:
// a request sent again unchanged and refused this way was never stored.
const INVALID = new Set(["MS004", "MS005"]);

function why(error: Failure): "epoch" | "refused" | "invalid" | "failed" {
  if (error?.code === "MS008") return "epoch";
  if (error?.code && INVALID.has(error.code)) return "invalid";
  return error?.code && REFUSALS.has(error.code) ? "refused" : "failed";
}

function warn(what: string, error: unknown, step: string): string {
  return logWarn(what, error, { route: MESSAGES_ROUTE, step });
}

type NameRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
};

const NAME_COLUMNS = "id, first_name, last_name, preferred_name, suffix, avatar_url";

function person(row: NameRow): ChatPerson {
  return {
    id: row.id,
    name: displayName(row),
    firstName: row.preferred_name?.trim() || row.first_name?.trim() || displayName(row),
    photo: row.avatar_url,
    deleted: false,
  };
}

const ROW_TYPES = new Set(["application", "commit", "welcome", "proposal"]);
const KINDS = new Set(["direct", "chat", "group", "team", "event"]);

export function createMessagesServer(client: SupabaseClient): MessagesServer {
  /** The event chats the person is in, by conversation; empty when they couldn't be read. */
  async function chatEvents(): Promise<Map<string, ChatEvent>> {
    const { data, error } = await client.rpc("event_chats");
    if (error) warn("Event chats read failed", error, "event_chats");
    type Raw = { conversation_id: string; event_id: string; event_title: string; group_name: string; closes_at: string; since_seq: number | null };
    return new Map(
      ((data ?? []) as Raw[]).map((e) => [
        e.conversation_id,
        { id: e.event_id, title: e.event_title, group: e.group_name, closesAt: e.closes_at, since: Number(e.since_seq ?? 0) },
      ]),
    );
  }

  async function storedBackup(orgId: string, profileId: string): Promise<StoredBackup | "none" | null> {
    const { data, error } = await bounded((signal) =>
      client.from("messages_backups").select("key_id, passkey_id, passkey_sealed_key").eq("org_id", orgId).eq("profile_id", profileId).abortSignal(signal).maybeSingle(),
    );
    if (error) {
      warn("Backup read failed", error, "messages_backups");
      return null;
    }
    if (data === null) return "none";
    const row = data as { key_id: string; passkey_id: string | null; passkey_sealed_key: string | null };
    const sealed = fromBytea(row.passkey_sealed_key);
    return { keyId: row.key_id, passkey: row.passkey_id && sealed ? { id: row.passkey_id, sealed } : null };
  }

  return {
    storedBackup,

    async saveBackup(orgId, profileId, keyId, sealed) {
      const updated = await bounded((signal) =>
        client
          .from("messages_backups")
          .update({ ciphertext: toBytea(sealed) })
          .eq("org_id", orgId)
          .eq("profile_id", profileId)
          .eq("key_id", keyId)
          .select("updated_at")
          .abortSignal(signal),
      );
      if (updated.error) {
        warn("Backup not saved", updated.error, "messages_backups");
        return "failed";
      }
      return (updated.data ?? []).length > 0 ? "saved" : "replaced";
    },

    async replaceBackup(orgId, profileId, keyId, sealed, passkey, over) {
      // Outside the try: failing here is the phone's, with nothing sent.
      const values = {
        key_id: keyId,
        ciphertext: toBytea(sealed),
        passkey_id: passkey?.id ?? null,
        passkey_sealed_key: passkey ? toBytea(passkey.sealed) : null,
      };
      const outcome = (error: { code?: string }) => (ANSWERED.test(error.code ?? "") ? "refused" : "unknown");
      try {
        // Updated in place, and added only when there is none: the ciphertext is never read back, so no upsert.
        // Both statements leave a backup that isn't in `over`, however late they reach the server.
        const updated = await bounded((signal) =>
          client
            .from("messages_backups")
            .update(values)
            .eq("org_id", orgId)
            .eq("profile_id", profileId)
            .in("key_id", [...over, keyId])
            .select("updated_at")
            .abortSignal(signal),
        );
        if (updated.error) {
          warn("Backup not saved", updated.error, "messages_backups");
          return outcome(updated.error);
        }
        if ((updated.data ?? []).length > 0) return "saved";
        const added = await bounded((signal) =>
          client.from("messages_backups").insert({ profile_id: profileId, ...values }).select("updated_at").abortSignal(signal),
        );
        if (added.error) {
          if (added.error.code === TAKEN) return "changed";
          warn("Backup not saved", added.error, "messages_backups");
          return outcome(added.error);
        }
        if ((added.data ?? []).length === 0) {
          warn("Backup not saved", { code: "no_rows" }, "messages_backups");
          return "refused";
        }
        return "saved";
      } catch {
        warn("Backup not saved", { code: "no_answer" }, "messages_backups");
        return "unknown";
      }
    },

    async savePasskey(orgId, profileId, keyId, passkey) {
      const updated = await bounded((signal) =>
        client
          .from("messages_backups")
          .update({ passkey_id: passkey.id, passkey_sealed_key: toBytea(passkey.sealed) })
          .eq("org_id", orgId)
          .eq("profile_id", profileId)
          .eq("key_id", keyId)
          .select("updated_at")
          .abortSignal(signal),
      );
      if (updated.error) warn("Backup passkey not saved", updated.error, "messages_backups");
      return !updated.error && (updated.data ?? []).length > 0;
    },

    async fetchBackup() {
      const { data, error } = await bounded((signal) => client.rpc("messages_backup_fetch").abortSignal(signal));
      if (error) {
        warn("Backup fetch failed", error, "messages_backup_fetch");
        return null;
      }
      const row = (Array.isArray(data) ? data[0] : data) as { ciphertext?: unknown; key_id?: unknown; wait_until?: unknown } | undefined | null;
      if (!row) return "none";
      if (typeof row.wait_until === "string") return { waitUntil: row.wait_until };
      const sealed = fromBytea(row.ciphertext);
      return sealed && typeof row.key_id === "string" ? { sealed, keyId: row.key_id } : null;
    },

    async deleteBackup(orgId, profileId, keyIds) {
      const { data, error } = await bounded((signal) =>
        client
          .from("messages_backups")
          .delete()
          .eq("org_id", orgId)
          .eq("profile_id", profileId)
          .in("key_id", keyIds)
          .select("updated_at")
          .abortSignal(signal),
      );
      if (error) {
        warn("Backup not deleted", error, "messages_backups");
        return null;
      }
      if ((data ?? []).length > 0) return "gone";
      // Nothing matched: it was deleted before, or another phone's is stored.
      const left = await storedBackup(orgId, profileId);
      return left === null ? null : left === "none" ? "gone" : "another";
    },

    async enabled(orgId) {
      const { data, error } = await bounded((signal) =>
        client.from("organizations").select("messages_enabled").eq("id", orgId).abortSignal(signal).maybeSingle(),
      );
      if (error || !data) throw new ReadError(warn("Messages setting read failed", error ?? { code: "no_rows" }, "organizations"));
      return (data as { messages_enabled: boolean }).messages_enabled === true;
    },

    async list(orgId) {
      const [listed, made] = await Promise.all([
        client.rpc("conversation_list"),
        client.from("conversations").select("id, created_by").eq("org_id", orgId).in("kind", ["direct", "chat"]),
      ]);
      if (listed.error || made.error) {
        warn("Conversations read failed", listed.error ?? made.error, "conversation_list");
        return null;
      }
      const makers = new Map(((made.data ?? []) as { id: string; created_by: string | null }[]).map((c) => [c.id, c.created_by]));
      type Raw = { conversation_id: string; kind: string; group_id: string | null; team_id: string | null; epoch: number; last_seq: number };
      const rows = (listed.data ?? []) as Raw[];
      // Read only by someone in one. A failed read leaves the chat listed, without its name or its close.
      const events = rows.some((r) => r.kind === "event") ? await chatEvents() : new Map<string, ChatEvent>();
      return rows.flatMap((r) => {
        if (!KINDS.has(r.kind)) return [];
        const kind = r.kind as ConversationKind;
        const groupId = kind === "group" ? r.group_id : null;
        const teamId = kind === "team" ? r.team_id : null;
        // A group's or team's chat with nothing to say whose it is has no people to read.
        if ((kind === "group" && !groupId) || (kind === "team" && !teamId)) return [];
        return [
          {
            id: r.conversation_id,
            kind,
            epoch: Number(r.epoch),
            lastSeq: Number(r.last_seq),
            createdBy: makers.get(r.conversation_id) ?? null,
            groupId,
            teamId,
            ...(kind === "event" && { event: events.get(r.conversation_id) ?? null }),
          },
        ];
      });
    },

    chatEvent: async (conversationId) => (await chatEvents()).get(conversationId) ?? null,

    async people(orgId, conversation) {
      if (conversation.kind === "group" || conversation.kind === "team") {
        // conversation_people() answers nothing for these: their people are the group's or the team's.
        const { data, error } = await fetchAll((from, to) =>
          (conversation.kind === "group"
            ? client.from("group_members").select("profile_id").eq("org_id", orgId).eq("group_id", conversation.groupId ?? "")
            : client.from("team_members").select("profile_id").eq("org_id", orgId).eq("team_id", conversation.teamId ?? "")
          )
            .order("profile_id")
            .range(from, to),
        );
        if (error) {
          warn("Conversation people read failed", error, conversation.kind === "group" ? "group_members" : "team_members");
          return null;
        }
        return [...new Set(((data ?? []) as { profile_id: string }[]).map((m) => m.profile_id))];
      }
      const { data, error } = await client.rpc("conversation_people", { _conversation_id: conversation.id });
      if (error) {
        warn("Conversation people read failed", error, "conversation_people");
        return null;
      }
      return ((data ?? []) as unknown[]).filter((id): id is string => typeof id === "string");
    },

    async titles(orgId, groupIds, teamIds) {
      const found: ChatTitles = { groups: new Map(), teams: new Map() };
      let wanted = [...new Set(groupIds)];
      if (teamIds.length > 0) {
        const { data, error } = await client.from("teams").select("id, name, group_id").eq("org_id", orgId).in("id", teamIds);
        if (error) {
          warn("Team names read failed", error, "teams");
          return null;
        }
        for (const t of (data ?? []) as { id: string; name: string; group_id: string }[]) {
          found.teams.set(t.id, { name: t.name, groupId: t.group_id });
        }
        wanted = [...new Set([...wanted, ...[...found.teams.values()].map((t) => t.groupId)])];
      }
      if (wanted.length > 0) {
        const { data, error } = await client.from("groups").select("id, name").eq("org_id", orgId).in("id", wanted);
        if (error) {
          warn("Group names read failed", error, "groups");
          return null;
        }
        for (const g of (data ?? []) as { id: string; name: string }[]) found.groups.set(g.id, g.name);
      }
      return found;
    },

    async removers(orgId, conversation, profileIds) {
      const found = new Set<string>();
      if (profileIds.length === 0) return found;
      if (conversation.kind === "event") {
        const { data, error } = await client.rpc("event_chat_hosts", { _conversation_id: conversation.id, _profile_ids: profileIds });
        // Refused while the chat is switched off, which says nothing about who hosts.
        if (error) {
          warn("Chat roles read failed", error, "event_chat_hosts");
          return null;
        }
        return new Set(((data ?? []) as unknown[]).filter((id): id is string => typeof id === "string"));
      }
      if (conversation.kind !== "group" && conversation.kind !== "team") return found;
      const { data, error } =
        conversation.kind === "group"
          ? await client
              .from("group_members")
              .select("profile_id")
              .eq("org_id", orgId)
              .eq("group_id", conversation.groupId ?? "")
              .eq("role", "leader")
              .in("profile_id", profileIds)
          : await client
              .from("team_members")
              .select("profile_id")
              .eq("org_id", orgId)
              .eq("team_id", conversation.teamId ?? "")
              .eq("is_leader", true)
              .in("profile_id", profileIds);
      if (error) {
        warn("Chat roles read failed", error, conversation.kind === "group" ? "group_members" : "team_members");
        return null;
      }
      for (const row of (data ?? []) as { profile_id: string }[]) found.add(row.profile_id);
      return found;
    },

    async member(orgId, conversation, profileId) {
      if (conversation.kind === "event") {
        const { data, error } = await client.rpc("event_chat_mine", { _conversation_id: conversation.id });
        if (error) warn("Own membership read failed", error, "event_chat_mine");
        return !error && typeof data === "boolean" ? data : null;
      }
      if (conversation.kind !== "group" && conversation.kind !== "team") return null;
      const { data, error } =
        conversation.kind === "group"
          ? await client
              .from("group_members")
              .select("profile_id")
              .eq("org_id", orgId)
              .eq("group_id", conversation.groupId ?? "")
              .eq("profile_id", profileId)
              .limit(1)
          : await client
              .from("team_members")
              .select("profile_id")
              .eq("org_id", orgId)
              .eq("team_id", conversation.teamId ?? "")
              .eq("profile_id", profileId)
              .limit(1);
      if (error) {
        warn("Own membership read failed", error, conversation.kind === "group" ? "group_members" : "team_members");
        return null;
      }
      return (data ?? []).length > 0;
    },

    async startDirect(otherId) {
      const { data, error } = await client.rpc("conversation_start_direct", { _other: otherId });
      if (error) warn("Direct message not started", error, "conversation_start_direct");
      return typeof data === "string" ? data : null;
    },

    async startChat(memberIds) {
      const { data, error } = await client.rpc("conversation_start_chat", { _member_ids: memberIds });
      if (error) warn("Chat not started", error, "conversation_start_chat");
      return typeof data === "string" ? data : null;
    },

    async leave(conversationId) {
      const { error } = await client.rpc("conversation_leave", { _conversation_id: conversationId });
      // Nothing to leave is someone who already left.
      if (error && error.code !== "MS006") {
        warn("Chat not left", error, "conversation_leave");
        return false;
      }
      return true;
    },

    async muted(conversationId, profileId) {
      const { data, error } = await client
        .from("conversation_members")
        .select("muted")
        .eq("conversation_id", conversationId)
        .eq("profile_id", profileId)
        .maybeSingle();
      if (error) {
        warn("Mute read failed", error, "conversation_members");
        return null;
      }
      return (data as { muted?: boolean } | null)?.muted === true;
    },

    async setMuted(conversationId, profileId, muted, own = false) {
      const { data, error } = await client
        .from("conversation_members")
        .update({ muted })
        .eq("conversation_id", conversationId)
        .eq("profile_id", profileId)
        .select("conversation_id");
      if (!error && data && data.length > 0) return true;
      if (!error && own) {
        // In a shared chat the row holds only the person's read point and mute, and is made on first use.
        // The server refuses it for anyone who can't read the chat. One made meanwhile, by another phone, is updated.
        const made = await client.from("conversation_members").insert({ conversation_id: conversationId, profile_id: profileId, muted });
        if (!made.error) return true;
        if (made.error.code === "23505") {
          const again = await client
            .from("conversation_members")
            .update({ muted })
            .eq("conversation_id", conversationId)
            .eq("profile_id", profileId)
            .select("conversation_id");
          if (!again.error && again.data && again.data.length > 0) return true;
        }
        warn("Mute not saved", made.error, "conversation_members");
        return false;
      }
      // No row changed is no mute saved: the person isn't in the conversation any more.
      warn("Mute not saved", error ?? { code: "no_rows" }, "conversation_members");
      return false;
    },

    async registerDevice(deviceId, credentialKey) {
      // Sign-out waits for a setup still running, so a connection that never answers can't hold it up.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      let result;
      try {
        result = await client
          .rpc("device_register", {
            _device_id: deviceId,
            _credential_key: toBytea(credentialKey),
          })
          .abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
      const { error } = result;
      if (error) warn("Device not registered", error, "device_register");
      return !error;
    },

    async signedInAs() {
      const { data } = await client.auth.getSession();
      return data.session?.user.id ?? null;
    },

    async removeDevice(deviceId) {
      // Sign-out deletes the phone's copy after this, so a connection that never answers can't hold that up.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      let result;
      try {
        result = await client.rpc("device_remove", { _device_id: deviceId }).abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
      const { error } = result;
      if (error && error.code !== "MS006") {
        warn("Device not removed", error, "device_remove");
        return false;
      }
      return true;
    },

    async setSignedOut(deviceId, lockedAt) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      let result;
      try {
        result = await client
          .rpc("device_set_signed_out", {
            _device_id: deviceId,
            // The function takes null; the generated types can't say so.
            _locked_at: lockedAt as string,
          })
          .abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
      const { error } = result;
      if (error) warn("Device not marked signed out", error, "device_set_signed_out");
      return !error;
    },

    async uploadKeyPackages(deviceId, keyPackages) {
      const { error } = await client.rpc("key_packages_upload", {
        _device_id: deviceId,
        _key_packages: keyPackages.map(toBytea),
      });
      if (error) warn("Key packages not uploaded", error, "key_packages_upload");
      return !error;
    },

    async keyPackagesRemaining(deviceId) {
      const { data, error } = await client.rpc("key_packages_remaining", { _device_id: deviceId });
      if (error) {
        warn("Key package count failed", error, "key_packages_remaining");
        return null;
      }
      return typeof data === "number" ? data : null;
    },

    async ownDeviceIds(orgId, profileId) {
      const { data, error } = await client.from("devices").select("id").eq("org_id", orgId).eq("profile_id", profileId);
      if (error) {
        warn("Devices read failed", error, "devices");
        return null;
      }
      return ((data ?? []) as { id: string }[]).map((d) => d.id);
    },

    async claim(conversationId, profileId, deviceId) {
      const { data, error } = await client.rpc("key_packages_claim", {
        _conversation_id: conversationId,
        _profile_id: profileId,
        ...(deviceId ? { _device_id: deviceId } : {}),
      });
      if (error) {
        warn("Key packages not claimed", error, "key_packages_claim");
        return null;
      }
      return ((data ?? []) as { device_id: string; key_package: unknown }[]).flatMap((row) => {
        const keyPackage = fromBytea(row.key_package);
        return keyPackage ? [{ deviceId: row.device_id, keyPackage }] : [];
      });
    },

    async send(conversationId, deviceId, epoch, ciphertext, id, notify) {
      // A connection that never answers ends in Not sent; sending again under the same id is stored once.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      let result;
      try {
        result = await client
          .rpc("mls_message_send", {
            _conversation_id: conversationId,
            _device_id: deviceId,
            _content_type: "application",
            _epoch: epoch,
            _ciphertext: toBytea(ciphertext),
            // Only a row that pushes names _notify, which only the seven-argument form takes; _id then has to be named too.
            ...(notify ? { _id: id, _notify: true } : id ? { _id: id } : {}),
          })
          .abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
      const { data, error } = result;
      if (error || data === null || data === undefined) {
        if (error?.code !== "MS008") warn("Message not stored", error, "mls_message_send");
        return { ok: false, why: why(error) };
      }
      return { ok: true, seq: Number(data) };
    },

    async commit(conversationId, deviceId, epoch, commit, welcomeDeviceIds, welcome, settles) {
      // No answer in time is no answer: the commit stays staged for the next catch-up to settle.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      let result;
      try {
        result = await client
          .rpc("conversation_commit", {
            _conversation_id: conversationId,
            _device_id: deviceId,
            _epoch: epoch,
            _commit: toBytea(commit),
            _welcome_device_ids: welcomeDeviceIds,
            // One welcome opens for every device the commit adds; each gets its own row.
            _welcomes: welcome ? welcomeDeviceIds.map(() => toBytea(welcome)) : [],
            _settles: settles,
          })
          .abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
      const { data, error } = result;
      if (error || data === null || data === undefined) {
        if (error?.code !== "MS008") warn("Commit not stored", error, "conversation_commit");
        return { ok: false, why: why(error) };
      }
      return { ok: true, seq: Number(data) };
    },

    async fetch(conversationId, deviceId, afterSeq, limit) {
      const { data, error } = await client.rpc("mls_messages_fetch", {
        _conversation_id: conversationId,
        _device_id: deviceId,
        _after_seq: afterSeq,
        _limit: limit,
      });
      if (error) {
        warn("Messages fetch failed", error, "mls_messages_fetch");
        return null;
      }
      type Raw = { id: string; seq: number; sender_device_id: string | null; content_type: string; epoch: number; ciphertext: unknown; created_at: string };
      return ((data ?? []) as Raw[]).flatMap((r) => {
        const bytes = fromBytea(r.ciphertext);
        if (!bytes || !ROW_TYPES.has(r.content_type)) return [];
        return [
          {
            id: r.id,
            seq: Number(r.seq),
            senderDeviceId: r.sender_device_id,
            type: r.content_type as ServerRow["type"],
            epoch: Number(r.epoch),
            bytes,
            at: r.created_at,
          },
        ];
      });
    },

    async pendingChanges(orgId, conversationId) {
      const { data, error } = await client
        .from("conversation_pending_changes")
        .select("id, change, profile_id, device_id")
        .eq("org_id", orgId)
        .eq("conversation_id", conversationId)
        .order("created_at")
        .order("id");
      if (error) {
        warn("Pending changes read failed", error, "conversation_pending_changes");
        return null;
      }
      type Raw = { id: string; change: string; profile_id: string; device_id: string | null };
      return ((data ?? []) as Raw[]).flatMap((r) =>
        r.change === "add" || r.change === "remove"
          ? [{ id: r.id, change: r.change, profileId: r.profile_id, deviceId: r.device_id }]
          : [],
      );
    },

    async pendingIn(orgId, conversationIds) {
      const found = new Set<string>();
      if (conversationIds.length === 0) return found;
      const { data, error } = await client
        .from("conversation_pending_changes")
        .select("conversation_id")
        .eq("org_id", orgId)
        .in("conversation_id", conversationIds)
        .limit(PENDING_ROWS);
      if (error) {
        warn("Pending changes read failed", error, "conversation_pending_changes");
        return null;
      }
      const rows = (data ?? []) as { conversation_id: string }[];
      // A full page may have been cut short, and then a conversation could be missing from it: say nothing.
      if (rows.length >= PENDING_ROWS) return null;
      for (const row of rows) found.add(row.conversation_id);
      return found;
    },

    async removals(orgId, conversationIds) {
      const found = new Map<string, string[]>();
      if (conversationIds.length === 0) return found;
      // A removal left off a cut-short list would stay readable here.
      const { data, error } = await fetchAll((from, to) =>
        client
          .from("message_removals")
          .select("conversation_id, message_id")
          .eq("org_id", orgId)
          .in("conversation_id", conversationIds)
          .order("message_id")
          .range(from, to),
      );
      if (error) {
        warn("Removed messages read failed", error, "message_removals");
        return null;
      }
      for (const row of (data ?? []) as { conversation_id: string; message_id: string }[]) {
        found.set(row.conversation_id, [...(found.get(row.conversation_id) ?? []), row.message_id]);
      }
      return found;
    },

    async conversationDevices(conversationId) {
      // A device left off a cut-short list would be taken as removed, and its messages hidden.
      const { data, error } = await fetchAll((from, to) =>
        client.rpc("conversation_devices", { _conversation_id: conversationId }).order("device_id").range(from, to),
      );
      if (error) {
        warn("Conversation devices read failed", error, "conversation_devices");
        return null;
      }
      const found = new Map<string, string>();
      for (const row of (data ?? []) as { device_id: unknown; profile_id: unknown }[]) {
        if (typeof row.device_id === "string" && typeof row.profile_id === "string") found.set(row.device_id, row.profile_id);
      }
      return found;
    },

    async profiles(orgId, ids) {
      const found = new Map<string, ChatPerson>();
      if (ids.length === 0) return found;
      const [{ data, error }, hidden] = await Promise.all([
        client.from("profiles_directory").select(NAME_COLUMNS).eq("org_id", orgId).in("id", ids),
        fetchHiddenPeople(client),
      ]);
      if (error || hidden.error) {
        warn("Conversation names read failed", error ?? hidden.error, error ? "profiles_directory" : "hidden_group_people");
        return null;
      }
      for (const row of fillPeople((data ?? []) as unknown as NameRow[], ids, hiddenById(hidden.data))) found.set(row.id, person(row));
      return found;
    },

    async messageable(orgId, profileId) {
      const mine = await client.from("group_members").select("group_id").eq("org_id", orgId).eq("profile_id", profileId);
      if (mine.error) {
        warn("Own groups read failed", mine.error, "group_members");
        return null;
      }
      const groupIds = ((mine.data ?? []) as { group_id: string }[]).map((g) => g.group_id);
      if (groupIds.length === 0) return [];
      const theirs = await client.from("group_members").select("profile_id").eq("org_id", orgId).in("group_id", groupIds);
      if (theirs.error) {
        warn("Group members read failed", theirs.error, "group_members");
        return null;
      }
      const ids = [...new Set(((theirs.data ?? []) as { profile_id: string }[]).map((m) => m.profile_id))].filter(
        (id) => id !== profileId,
      );
      if (ids.length === 0) return [];
      // The server decides again when a conversation starts; this is only who to offer.
      const [{ data, error }, hidden] = await Promise.all([
        client
          .from("profiles_directory")
          .select(NAME_COLUMNS)
          .eq("org_id", orgId)
          .eq("has_login", true)
          .in("role", ["member", "admin"])
          .in("id", ids)
          .order("last_name")
          .order("first_name")
          .order("id"),
        fetchHiddenPeople(client),
      ]);
      if (error || hidden.error) {
        warn("People to message read failed", error ?? hidden.error, error ? "profiles_directory" : "hidden_group_people");
        return null;
      }
      const read = (data ?? []) as unknown as NameRow[];
      const unlisted = (hidden.data ?? []).filter((p) => p.has_login && ids.includes(p.id));
      if (unlisted.length === 0) return read.map(person);
      return fillPeople(
        read,
        unlisted.map((p) => p.id),
        hiddenById(unlisted),
      )
        .sort(byLastName)
        .map(person);
    },

    subscribe(profileId, onRows, onJoined) {
      let stopped = false;
      const channel = client
        .channel(`messages:${profileId}`, { config: { private: true } })
        .on("broadcast", { event: "rows" }, (message: { payload?: { conversation_id?: unknown } }) => {
          const id = message.payload?.conversation_id;
          if (!stopped && typeof id === "string") onRows(id);
        });
      // A private topic is joined with the member's own token.
      void client.realtime
        .setAuth()
        .then(() => {
          if (!stopped) {
            channel.subscribe((status: string) => {
              if (status === "SUBSCRIBED" && !stopped) onJoined?.();
            });
          }
        })
        .catch((error: unknown) => warn("Live messages not joined", error, "realtime"));
      return () => {
        stopped = true;
        void client.removeChannel(channel);
      };
    },
  };
}
