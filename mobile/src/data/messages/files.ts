import { BACKUP_RECORD_FILE, parseBackupRecord, type BackupRecord } from "./backup";
import { isUuid } from "./content";
import { parseConversation, type ConversationFile } from "./store";

/**
 * The messages folder, as `modules/two42-files` gives it: under Application
 * Support, left out of backups, protected by the phone. Paths are relative.
 */
export type Folder = {
  root(): string;
  prepare(folder: string): Promise<void>;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  list(folder: string): Promise<string[]>;
  /**
   * The same folder in the app group the notification service extension
   * shares, and its calls; absent or null in a build without the extension.
   */
  sharedRoot?(): string | null;
  moveToShared?(file: string): Promise<boolean>;
  sharedExists?(path: string): Promise<boolean>;
  sharedRemove?(path: string): Promise<void>;
};

/**
 * This phone as a member of the person's conversations. `batched: false` is
 * a device the server registered before its first key packages were in.
 */
export type DeviceRecord = { deviceId: string; registered: boolean; batched?: false };

/**
 * What one person's Messages keeps on this phone: the encrypted MLS store, a
 * record of the device, and one file of opened messages per conversation.
 * Never AsyncStorage and never the cache folder.
 */
export type MessageFiles = {
  /** The absolute path of the MLS store. */
  storePath(): string;
  storeExists(): Promise<boolean>;
  prepare(): Promise<void>;
  device(): Promise<DeviceRecord | null>;
  saveDevice(record: DeviceRecord): Promise<void>;
  conversation(id: string): Promise<ConversationFile | null>;
  saveConversation(id: string, file: ConversationFile): Promise<void>;
  /** The conversations this phone holds a file for. */
  conversationIds(): Promise<string[]>;
  /** Its file and its opened photos. */
  removeConversation(id: string): Promise<void>;
  /** The ids of the conversations this phone keeps a file for. */
  conversationIds(): Promise<string[]>;
  backupRecord(): Promise<BackupRecord>;
  saveBackupRecord(record: BackupRecord): Promise<void>;
  /** Everything of this person's: on sign-out and with the account. */
  wipe(): Promise<void>;
};

const STORE = "device.store";
const DEVICE = "device.json";
const BACKUP = BACKUP_RECORD_FILE;

export function createMessageFiles(folder: Folder, profileId: string): MessageFiles {
  if (!isUuid(profileId)) throw new Error("A messages folder is named for a person's id.");
  const at = (name: string) => `${profileId}/${name}`;
  // Where the store is: the shared folder once it has moved there, so the
  // notification service extension can open a pushed message. Settled by prepare().
  let shared = false;
  const sharedRoot = () => folder.sharedRoot?.() ?? null;
  const conversationFile = (id: string) => {
    if (!isUuid(id)) throw new Error("A conversation file is named for its id.");
    return at(`${id}.json`);
  };
  return {
    storePath: () => `${shared ? sharedRoot() : folder.root()}/${at(STORE)}`,
    storeExists: () => (shared && folder.sharedExists ? folder.sharedExists(at(STORE)) : folder.exists(at(STORE))),
    async prepare() {
      await folder.prepare(profileId);
      shared = false;
      if (!sharedRoot() || !folder.moveToShared) return;
      // Moved only while closed, so the store is never open under two names.
      if (await folder.moveToShared(at(STORE))) {
        shared = true;
        return;
      }
      // Nothing to move: a new store starts in the shared folder. One left where it was opens there.
      shared = !(await folder.exists(at(STORE)));
    },
    async device() {
      const raw = await folder.read(at(DEVICE));
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as Partial<DeviceRecord>;
        if (!isUuid(parsed.deviceId)) return null;
        const record: DeviceRecord = { deviceId: parsed.deviceId, registered: parsed.registered === true };
        return parsed.batched === false ? { ...record, batched: false } : record;
      } catch {
        return null;
      }
    },
    saveDevice: (record) => folder.write(at(DEVICE), JSON.stringify(record)),
    async conversation(id) {
      return parseConversation(await folder.read(conversationFile(id)));
    },
    async conversationIds() {
      const names = await folder.list(profileId);
      return names.flatMap((name) => (name.endsWith(".json") && isUuid(name.slice(0, -5)) ? [name.slice(0, -5)] : []));
    },
    saveConversation: (id, file) => folder.write(conversationFile(id), JSON.stringify(file)),
    async removeConversation(id) {
      // Each runs even if the other fails, so opened photos don't outlive their conversation.
      const results = await Promise.allSettled([folder.remove(conversationFile(id)), folder.remove(at(`photos/${id}`))]);
      const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) throw failed.reason;
    },
    async conversationIds() {
      const names = await folder.list(profileId);
      return names.filter((n) => n.endsWith(".json") && isUuid(n.slice(0, -5))).map((n) => n.slice(0, -5));
    },
    backupRecord: async () => parseBackupRecord(await folder.read(at(BACKUP))),
    saveBackupRecord: (record) => folder.write(at(BACKUP), JSON.stringify(record)),
    async wipe() {
      await folder.remove(profileId);
      if (sharedRoot()) await folder.sharedRemove?.(profileId);
    },
  };
}

/** A folder in memory, for tests. */
export function memoryFolder(): Folder & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    root: () => "/support/messages",
    prepare: async () => {},
    read: async (file) => files.get(file) ?? null,
    write: async (file, text) => {
      files.set(file, text);
    },
    remove: async (path) => {
      for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key);
    },
    exists: async (path) => files.has(path),
    list: async (folder) =>
      [...files.keys()].filter((key) => key.startsWith(`${folder}/`)).map((key) => key.slice(folder.length + 1)),
  };
}
