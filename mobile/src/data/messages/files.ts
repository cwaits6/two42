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
  removeConversation(id: string): Promise<void>;
  /** Everything of this person's: on sign-out and with the account. */
  wipe(): Promise<void>;
};

const STORE = "device.store";
const DEVICE = "device.json";

export function createMessageFiles(folder: Folder, profileId: string): MessageFiles {
  if (!isUuid(profileId)) throw new Error("A messages folder is named for a person's id.");
  const at = (name: string) => `${profileId}/${name}`;
  const conversationFile = (id: string) => {
    if (!isUuid(id)) throw new Error("A conversation file is named for its id.");
    return at(`${id}.json`);
  };
  return {
    storePath: () => `${folder.root()}/${at(STORE)}`,
    storeExists: () => folder.exists(at(STORE)),
    prepare: () => folder.prepare(profileId),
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
    saveConversation: (id, file) => folder.write(conversationFile(id), JSON.stringify(file)),
    removeConversation: (id) => folder.remove(conversationFile(id)),
    wipe: () => folder.remove(profileId),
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
