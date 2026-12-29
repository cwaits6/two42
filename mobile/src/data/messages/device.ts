import { logWarn } from "@/log";

import { backupKeyIdName } from "./backup";
import type { DeviceRecord, MessageFiles } from "./files";
import { identityOf } from "./identity";
import { MESSAGES_ROUTE, type MessagesServer } from "./server";

/** A device the MLS module has open; the number means nothing outside it. */
export type Handle = number;

export type Processed = {
  kind: "application" | "commit" | "proposal" | "removed" | "own";
  epoch: bigint;
  senderIdentity: Uint8Array;
  plaintext: Uint8Array;
};

/** The calls of `modules/two42-mls` that Messages makes. */
export type Mls = {
  createStoreKey(): Promise<Uint8Array>;
  createDevice(identity: Uint8Array, store: { path: string; key: Uint8Array }): Promise<Handle>;
  openDevice(store: { path: string; key: Uint8Array }): Promise<Handle>;
  closeDevice(device: Handle): Promise<void>;
  devicePublicKey(device: Handle): Promise<Uint8Array>;
  createKeyPackages(device: Handle, count: number): Promise<Uint8Array[]>;
  createGroup(device: Handle, groupId: Uint8Array): Promise<void>;
  addMembers(device: Handle, groupId: Uint8Array, keyPackages: readonly Uint8Array[]): Promise<{ commit: Uint8Array; welcome: Uint8Array }>;
  removeMembers(device: Handle, groupId: Uint8Array, identities: readonly Uint8Array[]): Promise<{ commit: Uint8Array }>;
  mergePendingCommit(device: Handle, groupId: Uint8Array, commit: Uint8Array): Promise<bigint>;
  clearPendingCommit(device: Handle, groupId: Uint8Array, commit: Uint8Array | null): Promise<void>;
  joinFromWelcome(device: Handle, welcome: Uint8Array): Promise<Uint8Array>;
  encrypt(device: Handle, groupId: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array>;
  processMessage(device: Handle, groupId: Uint8Array, message: Uint8Array): Promise<Processed>;
  groupMembers(device: Handle, groupId: Uint8Array): Promise<Uint8Array[]>;
  forgetOpened(device: Handle, groupId: Uint8Array): Promise<void>;
  keyPackageIdentity(keyPackage: Uint8Array): Promise<Uint8Array>;
  saveState(name: string, bytes: Uint8Array): Promise<void>;
  loadState(name: string): Promise<Uint8Array | null>;
  deleteState(name: string): Promise<void>;
  backupSeal(key: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array>;
  backupOpen(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array>;
};

/** The module's failure code, and nothing else of the error. */
export function mlsCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown";
}

export type OpenDevice = { handle: Handle; deviceId: string };

/** A first upload, and what a top-up brings the supply back to. The server holds at most 100 unclaimed. */
export const KEY_PACKAGE_BATCH = 50;
/** Under this many left, the phone uploads more. */
export const KEY_PACKAGE_LOW = 20;

/** Where the store's key is kept in the keychain: one per person. */
export function storeKeyName(profileId: string): string {
  return `msg-${profileId}`;
}

function warn(what: string, error: unknown, step: string): void {
  logWarn(what, { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step });
}

/**
 * Opens this phone's device for the person, making it the first time: its
 * id, the key of its store, its credential, its registration and a batch of
 * key packages. Each step leaves a record the next run picks up from, so a
 * phone that stopped midway finishes rather than starting a second device.
 *
 * A key with no files is a reinstalled app: iOS keeps the keychain and
 * deletes the files. The old device can never be opened again, so the key is
 * deleted and the phone registers as a new device.
 *
 * Null when the phone couldn't be made ready; the same call can be made again.
 */
export async function openOrCreateDevice(
  profileId: string,
  deps: { mls: Mls; files: MessageFiles; server: MessagesServer; newId: () => string },
): Promise<OpenDevice | null> {
  const { mls, files, server } = deps;
  const keyName = storeKeyName(profileId);
  try {
    await files.prepare();
    let record = await files.device();
    let key = await mls.loadState(keyName);
    const stored = await files.storeExists();

    if (record && key && stored) {
      let handle: Handle | null = null;
      try {
        handle = await mls.openDevice({ path: files.storePath(), key });
      } catch (error) {
        if (mlsCode(error) !== "invalid_state") throw error;
        // A store that will not open has no way back: its keys are in it.
        warn("Messages store would not open", error, "open_device");
      }
      if (handle !== null) return await ready(handle, record);
    }

    if (!record || !key || stored || record.registered) {
      // Anything short of a record, a key and no store yet is a device that can't be finished. A registered
      // device that lost its store is retired too: the server holds its old key under that id. So is one whose
      // registration went unanswered, and the id is kept until the server confirms, so a later run retires it.
      if (record) {
        await asOwner();
        if (!(await server.removeDevice(record.deviceId))) return null;
      }
      // Before the files go: the id alone lets this phone store a backup, and one made without
      // the conversations would take the place of the backup the person is about to restore.
      await mls.deleteState(backupKeyIdName(profileId));
      await files.wipe();
      await mls.deleteState(keyName);
      await files.prepare();
      record = { deviceId: deps.newId(), registered: false };
      await files.saveDevice(record);
      key = await mls.createStoreKey();
      await mls.saveState(keyName, key);
    }

    const handle = await mls.createDevice(identityOf(profileId, record.deviceId), { path: files.storePath(), key });
    return await ready(handle, record);
  } catch (error) {
    warn("Messages setup failed", error, "device_setup");
    return null;
  }

  /** The handle is closed unless it is handed on, so the next attempt can open the store again. */
  async function ready(handle: Handle, record: DeviceRecord): Promise<OpenDevice | null> {
    try {
      return await finish(handle, record);
    } catch (error) {
      await mls.closeDevice(handle).catch(() => undefined);
      throw error;
    }
  }

  async function finish(handle: Handle, record: DeviceRecord): Promise<OpenDevice | null> {
    await asOwner();
    if (!record.registered) {
      if (!(await server.registerDevice(record.deviceId, await mls.devicePublicKey(handle)))) {
        await mls.closeDevice(handle);
        return null;
      }
      // Saved at once, so a sign-out before the first batch is in still removes it from the server.
      record = { deviceId: record.deviceId, registered: true, batched: false };
      await files.saveDevice(record);
    } else {
      // Asked again on each open, so a phone the server forgot is known to it again.
      await server.registerDevice(record.deviceId, await mls.devicePublicKey(handle));
    }
    if (record.batched === false) {
      if (!(await firstBatch(handle, record.deviceId))) {
        await mls.closeDevice(handle);
        return null;
      }
      await files.saveDevice({ deviceId: record.deviceId, registered: true });
    } else {
      await topUp(handle, record.deviceId);
    }
    return { handle, deviceId: record.deviceId };
  }

  /**
   * Only what the server lacks of a batch: an upload whose answer was lost is
   * already there, and the server holds at most 100 unclaimed.
   */
  async function firstBatch(handle: Handle, deviceId: string): Promise<boolean> {
    const left = await server.keyPackagesRemaining(deviceId);
    if (left === null) return false;
    if (left >= KEY_PACKAGE_BATCH) return true;
    await asOwner();
    return server.uploadKeyPackages(deviceId, await mls.createKeyPackages(handle, KEY_PACKAGE_BATCH - left));
  }

  /** Every call runs as whoever is signed in now, so a setup that outlived its person's session stops. */
  async function asOwner(): Promise<void> {
    if ((await server.signedInAs()) !== profileId) throw new Error("Signed in as someone else");
  }

  async function topUp(handle: Handle, deviceId: string): Promise<void> {
    const left = await server.keyPackagesRemaining(deviceId);
    if (left === null || left >= KEY_PACKAGE_LOW) return;
    await asOwner();
    await server.uploadKeyPackages(deviceId, await mls.createKeyPackages(handle, KEY_PACKAGE_BATCH - left));
  }
}
