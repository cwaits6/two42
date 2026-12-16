import { isUuid } from "./content";

/**
 * A device's MLS identity: its person and its own id, so two phones of one
 * person are two members of a group.
 */
export function identityOf(profileId: string, deviceId: string): Uint8Array {
  return new TextEncoder().encode(`${profileId}:${deviceId}`);
}

export function readIdentity(identity: Uint8Array): { profileId: string; deviceId: string } | null {
  let value: string;
  try {
    value = new TextDecoder("utf-8", { fatal: true }).decode(identity);
  } catch {
    return null;
  }
  const [profileId, deviceId, ...rest] = value.split(":");
  return rest.length === 0 && isUuid(profileId) && isUuid(deviceId) ? { profileId, deviceId } : null;
}

/**
 * The MLS group of a conversation, named for the device that made it. A
 * device that makes one and loses the first commit to another device joins
 * that device's group instead, under a different id, and a phone that stopped
 * between joining and saving finds the group again from the welcome's sender.
 */
export function groupIdOf(conversationId: string, creatorDeviceId: string): Uint8Array {
  return new TextEncoder().encode(`${conversationId}:${creatorDeviceId}`);
}

const HEX = "0123456789abcdef";

/** Bytes as Postgres reads a bytea from JSON. */
export function toBytea(bytes: Uint8Array): string {
  let out = "\\x";
  for (const byte of bytes) out += HEX[byte >> 4] + HEX[byte & 15];
  return out;
}

/** A bytea as the API returns it; null for anything else. */
export function fromBytea(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || !/^\\x([0-9a-fA-F]{2})*$/.test(value)) return null;
  const bytes = new Uint8Array((value.length - 2) / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(value.slice(2 + i * 2, 4 + i * 2), 16);
  return bytes;
}
