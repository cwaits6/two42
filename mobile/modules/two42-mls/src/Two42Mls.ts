import { requireNativeModule } from "expo";

import { decodeFields, encodeFields, readUint32, uint32 } from "./wire";

// The native side is one function: a numbered operation and a framed request
// in, a status byte and a framed reply out (rust/src/lib.rs).
type NativeMls = { call(op: number, input: Uint8Array): Promise<Uint8Array> };

let native: NativeMls | undefined;
function library(): NativeMls {
  native ??= requireNativeModule<NativeMls>("Two42Mls");
  return native;
}

const OP = {
  createDevice: 1,
  openDevice: 2,
  closeDevice: 4,
  createKeyPackages: 5,
  createGroup: 6,
  addMembers: 7,
  removeMembers: 8,
  joinFromWelcome: 9,
  encrypt: 10,
  processMessage: 11,
  groupMembers: 12,
  createStoreKey: 13,
  mergePendingCommit: 14,
  clearPendingCommit: 15,
  devicePublicKey: 16,
  forgetOpened: 17,
  keyPackageIdentity: 18,
  backupSeal: 19,
  backupOpen: 20,
} as const;

/** Why a call failed, named after the Rust library's `Failure` numbers. */
const FAILURES = {
  1: "bad_request",
  2: "unknown_device",
  3: "unknown_group",
  4: "invalid_key_package",
  5: "invalid_message",
  6: "invalid_welcome",
  7: "unknown_member",
  8: "invalid_state",
  9: "group_exists",
  10: "mls_failure",
  11: "pending_commit",
  12: "no_pending_commit",
  13: "storage",
  14: "store_exists",
  15: "store_in_use",
  16: "wrong_key",
  255: "internal",
} as const;

export type MlsFailure = (typeof FAILURES)[keyof typeof FAILURES];

/**
 * A failed call. It carries only which kind of failure it was: never a key,
 * a message or a state, so it is safe to hand to the log helper.
 */
export class MlsError extends Error {
  readonly code: MlsFailure;

  constructor(code: MlsFailure) {
    super(`MLS call failed: ${code}`);
    this.name = "MlsError";
    this.code = code;
  }
}

async function call(op: number, fields: readonly Uint8Array[]): Promise<Uint8Array[]> {
  const reply = await library().call(op, encodeFields(fields));
  if (reply.length === 0) throw new MlsError("internal");
  if (reply[0] !== 0) throw new MlsError(FAILURES[reply[0] as keyof typeof FAILURES] ?? "internal");
  const replied = decodeFields(reply.subarray(1));
  if (!replied) throw new MlsError("internal");
  return replied;
}

/** A device this process has open. The number means nothing outside it. */
export type DeviceHandle = number & { readonly __mlsDevice: unique symbol };

const KINDS = { 1: "application", 2: "commit", 3: "proposal", 4: "removed", 5: "own" } as const;

export type ProcessedMessage = {
  /**
   * `application` carries `plaintext`. `commit` changed the group's members
   * or keys. `removed` is a commit that removed this device, which can open
   * nothing sent after it. `own` is this device's own message or commit
   * handed back.
   */
  kind: (typeof KINDS)[keyof typeof KINDS];
  /** The group's epoch once the message is applied. */
  epoch: bigint;
  /** The sender's identity, as given to `createDevice`. Empty for `own`. */
  senderIdentity: Uint8Array;
  plaintext: Uint8Array;
};

/**
 * Where a device's state is kept: an encrypted file, and the key that opens
 * it. `path` is an absolute file path or a `file://` URI of one, in a folder
 * the phone never clears on its own and that is readable after the first
 * unlock. `key` comes from `createStoreKey` and is kept only through
 * `saveState`.
 */
export type DeviceStore = { path: string; key: Uint8Array };

// A `file://` URI names a file on this phone when its host is empty or
// `localhost`; the path starts at the slash after the host.
function localPath(uri: string): string {
  const rest = uri.slice("file://".length);
  const slash = rest.indexOf("/");
  const host = slash < 0 ? rest : rest.slice(0, slash);
  if (slash < 0 || (host !== "" && host !== "localhost")) throw new MlsError("bad_request");
  try {
    return decodeURIComponent(rest.slice(slash));
  } catch {
    throw new MlsError("bad_request");
  }
}

function storeFields(store: DeviceStore): Uint8Array[] {
  const path = store.path.startsWith("file://") ? localPath(store.path) : store.path;
  return [new TextEncoder().encode(path), store.key];
}

/** A random key for a new store. Keep it with `saveState`; without it the store cannot be opened. */
export async function createStoreKey(): Promise<Uint8Array> {
  const [key] = await call(OP.createStoreKey, []);
  return key;
}

/**
 * Makes this device's credential and signature key under `identity`, which
 * every member of a group it joins can read. The app names a device by its
 * person and device ids, so two devices of one person are two members.
 *
 * With `store`, the device's state is the encrypted file there, saved by
 * every call that changes it; `store_exists` when the file already holds a
 * device. Without it the device lives in memory and is gone when closed.
 */
export async function createDevice(identity: Uint8Array, store?: DeviceStore): Promise<DeviceHandle> {
  const [handle] = await call(OP.createDevice, store ? [identity, ...storeFields(store)] : [identity]);
  return readUint32(handle) as DeviceHandle;
}

/**
 * Opens the device a store holds. Throws `invalid_state` for a missing or
 * damaged file or a wrong key, and `store_in_use` while the same file is
 * open as another device.
 */
export async function openDevice(store: DeviceStore): Promise<DeviceHandle> {
  const [handle] = await call(OP.openDevice, storeFields(store));
  return readUint32(handle) as DeviceHandle;
}

/** Drops the device from memory. Everything it changed is already in its store. */
export async function closeDevice(device: DeviceHandle): Promise<void> {
  await call(OP.closeDevice, [uint32(device)]);
}

/**
 * The public half of the device's signature key, which its credential
 * carries in every group. The server keeps it with the device's row; it
 * opens nothing.
 */
export async function devicePublicKey(device: DeviceHandle): Promise<Uint8Array> {
  const [key] = await call(OP.devicePublicKey, [uint32(device)]);
  return key;
}

/** Key packages others use to add this device to a group; each works once. */
export async function createKeyPackages(device: DeviceHandle, count: number): Promise<Uint8Array[]> {
  return call(OP.createKeyPackages, [uint32(device), uint32(count)]);
}

export async function createGroup(device: DeviceHandle, groupId: Uint8Array): Promise<void> {
  await call(OP.createGroup, [uint32(device), groupId]);
}

/**
 * Stages an add of one member per key package. `commit` goes to the server
 * for the devices already in the group and `welcome` for the ones added. The
 * group does not change until `mergePendingCommit`; until the commit is
 * merged or cleared, `addMembers`, `removeMembers` and `encrypt` throw
 * `pending_commit`.
 */
export async function addMembers(
  device: DeviceHandle,
  groupId: Uint8Array,
  keyPackages: readonly Uint8Array[],
): Promise<{ commit: Uint8Array; welcome: Uint8Array }> {
  const [commit, welcome] = await call(OP.addMembers, [uint32(device), groupId, ...keyPackages]);
  return { commit, welcome };
}

/**
 * Stages the removal of the devices with these identities, the same way.
 * `commit` goes to every device, the removed ones included.
 */
export async function removeMembers(
  device: DeviceHandle,
  groupId: Uint8Array,
  identities: readonly Uint8Array[],
): Promise<{ commit: Uint8Array }> {
  const [commit] = await call(OP.removeMembers, [uint32(device), groupId, ...identities]);
  return { commit };
}

/**
 * Applies the staged commit, once the server has stored it, and returns the
 * group's new epoch. `commit` is the commit the server stored. Throws
 * `no_pending_commit` when it is not the one staged: nothing is, or the
 * answer came after that commit was settled and another was staged.
 */
export async function mergePendingCommit(
  device: DeviceHandle,
  groupId: Uint8Array,
  commit: Uint8Array,
): Promise<bigint> {
  const [epoch] = await call(OP.mergePendingCommit, [uint32(device), groupId, commit]);
  return new DataView(epoch.buffer, epoch.byteOffset, epoch.byteLength).getBigUint64(0);
}

/**
 * Drops the staged commit, once the server has refused it. The group is as
 * it was before the commit was staged. Only for a commit the server is known
 * to have refused: a device that clears a commit the server stored can no
 * longer follow the group.
 *
 * `commit` is the commit the server refused. Does nothing when it is not the
 * one staged, so an answer that comes late never drops a later commit. Pass
 * `null` to drop whichever commit is staged, for a commit whose bytes are
 * gone: staged before a restart and not among what the server stored.
 */
export async function clearPendingCommit(
  device: DeviceHandle,
  groupId: Uint8Array,
  commit: Uint8Array | null,
): Promise<void> {
  await call(OP.clearPendingCommit, commit ? [uint32(device), groupId, commit] : [uint32(device), groupId]);
}

/** Joins the group a welcome invites this device to, and returns its id. */
export async function joinFromWelcome(device: DeviceHandle, welcome: Uint8Array): Promise<Uint8Array> {
  const [groupId] = await call(OP.joinFromWelcome, [uint32(device), welcome]);
  return groupId;
}

export async function encrypt(device: DeviceHandle, groupId: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const [ciphertext] = await call(OP.encrypt, [uint32(device), groupId, plaintext]);
  return ciphertext;
}

/**
 * Opens a commit or a message from the group, in the order the server
 * delivered them. Throws `invalid_message` for one that was changed, is out
 * of order, or is not for this device, and `storage` when it could not be
 * saved as opened, in which case it opens again later. A message already
 * opened returns the same text again until `forgetOpened`.
 *
 * Another device's commit also drops a commit staged here, which the server
 * can no longer accept. The commit staged here, handed back by the server,
 * is merged: `own`, with the new epoch.
 */
export async function processMessage(
  device: DeviceHandle,
  groupId: Uint8Array,
  message: Uint8Array,
): Promise<ProcessedMessage> {
  const [kind, epoch, senderIdentity, plaintext] = await call(OP.processMessage, [uint32(device), groupId, message]);
  const named = KINDS[kind[0] as keyof typeof KINDS];
  if (!named) throw new MlsError("internal");
  return {
    kind: named,
    epoch: new DataView(epoch.buffer, epoch.byteOffset, epoch.byteLength).getBigUint64(0),
    senderIdentity,
    plaintext,
  };
}

/**
 * Drops what the group's opened messages were kept as. Until then the same
 * bytes given to `processMessage` return the same text, so call it only
 * once that text is saved.
 */
export async function forgetOpened(device: DeviceHandle, groupId: Uint8Array): Promise<void> {
  await call(OP.forgetOpened, [uint32(device), groupId]);
}

/**
 * The identity in a key package's credential, once its signature checks
 * out: who adding the package adds. Throws `invalid_key_package` for one
 * that does not check out.
 */
export async function keyPackageIdentity(keyPackage: Uint8Array): Promise<Uint8Array> {
  const [identity] = await call(OP.keyPackageIdentity, [keyPackage]);
  return identity;
}

/** The identity of every device in the group, for choosing whom to remove. */
export async function groupMembers(device: DeviceHandle, groupId: Uint8Array): Promise<Uint8Array[]> {
  return call(OP.groupMembers, [uint32(device), groupId]);
}

/**
 * Seals a backup under the person's Messages key: Argon2id stretches the key
 * with a new random salt, and AES-256-GCM seals `plaintext` with what it
 * makes, which never leaves the library. What it returns holds everything
 * opening it needs but the key.
 */
export async function backupSeal(key: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const [sealed] = await call(OP.backupSeal, [key, plaintext]);
  return sealed;
}

/**
 * Opens what `backupSeal` made. Throws `wrong_key` for a wrong key or a
 * changed backup, with nothing to tell them apart, and `bad_request` for
 * bytes that are not a backup.
 */
export async function backupOpen(key: Uint8Array, sealed: Uint8Array): Promise<Uint8Array> {
  const [plaintext] = await call(OP.backupOpen, [key, sealed]);
  return plaintext;
}
