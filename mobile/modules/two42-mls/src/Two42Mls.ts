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
  exportState: 3,
  closeDevice: 4,
  createKeyPackages: 5,
  createGroup: 6,
  addMembers: 7,
  removeMembers: 8,
  joinFromWelcome: 9,
  encrypt: 10,
  processMessage: 11,
  groupMembers: 12,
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
   * nothing sent after it. `own` is this device's own message handed back.
   */
  kind: (typeof KINDS)[keyof typeof KINDS];
  /** The group's epoch once the message is applied. */
  epoch: bigint;
  /** The sender's identity, as given to `createDevice`. Empty for `own`. */
  senderIdentity: Uint8Array;
  plaintext: Uint8Array;
};

/**
 * Makes this device's credential and signature key under `identity`, which
 * every member of a group it joins can read. The app names a device by its
 * person and device ids, so two devices of one person are two members.
 */
export async function createDevice(identity: Uint8Array): Promise<DeviceHandle> {
  const [handle] = await call(OP.createDevice, [identity]);
  return readUint32(handle) as DeviceHandle;
}

/** Opens a device from what `exportState` returned. */
export async function openDevice(state: Uint8Array): Promise<DeviceHandle> {
  const [handle] = await call(OP.openDevice, [state]);
  return readUint32(handle) as DeviceHandle;
}

/**
 * Everything the device needs to carry on after the app restarts: its
 * private keys and every group's state. Keep it only in secure storage
 * (`secureState.ts`), and save it after each call that changes it.
 */
export async function exportState(device: DeviceHandle): Promise<Uint8Array> {
  const [state] = await call(OP.exportState, [uint32(device)]);
  return state;
}

/** Drops the device from memory. Export its state first. */
export async function closeDevice(device: DeviceHandle): Promise<void> {
  await call(OP.closeDevice, [uint32(device)]);
}

/** Key packages others use to add this device to a group; each works once. */
export async function createKeyPackages(device: DeviceHandle, count: number): Promise<Uint8Array[]> {
  return call(OP.createKeyPackages, [uint32(device), uint32(count)]);
}

export async function createGroup(device: DeviceHandle, groupId: Uint8Array): Promise<void> {
  await call(OP.createGroup, [uint32(device), groupId]);
}

/**
 * Adds one member per key package. `commit` goes to the devices already in
 * the group and `welcome` to the ones added.
 */
export async function addMembers(
  device: DeviceHandle,
  groupId: Uint8Array,
  keyPackages: readonly Uint8Array[],
): Promise<{ commit: Uint8Array; welcome: Uint8Array }> {
  const [commit, welcome] = await call(OP.addMembers, [uint32(device), groupId, ...keyPackages]);
  return { commit, welcome };
}

/** Removes the devices with these identities. `commit` goes to every device, the removed ones included. */
export async function removeMembers(
  device: DeviceHandle,
  groupId: Uint8Array,
  identities: readonly Uint8Array[],
): Promise<{ commit: Uint8Array }> {
  const [commit] = await call(OP.removeMembers, [uint32(device), groupId, ...identities]);
  return { commit };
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
 * of order, or is not for this device.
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

/** The identity of every device in the group, for choosing whom to remove. */
export async function groupMembers(device: DeviceHandle, groupId: Uint8Array): Promise<Uint8Array[]> {
  return call(OP.groupMembers, [uint32(device), groupId]);
}
