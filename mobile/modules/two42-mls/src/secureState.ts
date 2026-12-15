import * as SecureStore from "expo-secure-store";

import { fromBase64, toBase64 } from "./wire";

// A device's exported state holds its private keys, so it lives only in the
// iOS keychain or, on Android, in storage encrypted with a Keystore key:
// never in a file or in AsyncStorage.
const OPTIONS: SecureStore.SecureStoreOptions = {
  // Readable for a push that arrives while the phone is locked, and never
  // copied to another phone by a backup: two phones running one MLS state
  // would break the group for both.
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// A stored item stays under the size some Android versions warn about.
const PIECE_LENGTH = 1800;

const NAME = /^[A-Za-z0-9_-]{1,40}$/;

type Manifest = { generation: number; pieces: number };

function manifestKey(name: string): string {
  return `mls.${name}.manifest`;
}

function pieceKey(name: string, generation: number, piece: number): string {
  return `mls.${name}.${generation}.${piece}`;
}

function checked(name: string): string {
  if (!NAME.test(name)) throw new Error("An MLS state name is letters, digits, - and _ only.");
  return name;
}

async function readManifest(name: string): Promise<Manifest | null> {
  const stored = await SecureStore.getItemAsync(manifestKey(name), OPTIONS);
  if (!stored) return null;
  try {
    const parsed: unknown = JSON.parse(stored);
    const { generation, pieces } = parsed as Partial<Manifest>;
    if (Number.isSafeInteger(generation) && Number.isSafeInteger(pieces) && generation! >= 0 && pieces! >= 0) {
      return { generation: generation!, pieces: pieces! };
    }
  } catch {
    // An unreadable manifest is the same as none.
  }
  return null;
}

async function deletePieces(name: string, manifest: Manifest): Promise<void> {
  for (let piece = 0; piece < manifest.pieces; piece++) {
    await SecureStore.deleteItemAsync(pieceKey(name, manifest.generation, piece), OPTIONS);
  }
}

/**
 * Saves a device's exported state under `name`. The new pieces are written
 * beside the old ones and the manifest last, so a save cut short leaves the
 * state saved before it readable.
 */
export async function saveState(name: string, state: Uint8Array): Promise<void> {
  checked(name);
  const previous = await readManifest(name);
  const text = toBase64(state);
  const next: Manifest = {
    generation: previous ? previous.generation + 1 : 0,
    pieces: Math.ceil(text.length / PIECE_LENGTH),
  };
  for (let piece = 0; piece < next.pieces; piece++) {
    const part = text.slice(piece * PIECE_LENGTH, (piece + 1) * PIECE_LENGTH);
    await SecureStore.setItemAsync(pieceKey(name, next.generation, piece), part, OPTIONS);
  }
  await SecureStore.setItemAsync(manifestKey(name), JSON.stringify(next), OPTIONS);
  if (previous) await deletePieces(name, previous);
}

/** The state saved under `name`, or null when none is saved or a piece of it is missing. */
export async function loadState(name: string): Promise<Uint8Array | null> {
  checked(name);
  const manifest = await readManifest(name);
  if (!manifest) return null;
  let text = "";
  for (let piece = 0; piece < manifest.pieces; piece++) {
    const part = await SecureStore.getItemAsync(pieceKey(name, manifest.generation, piece), OPTIONS);
    if (part === null) return null;
    text += part;
  }
  return fromBase64(text);
}

export async function deleteState(name: string): Promise<void> {
  checked(name);
  const manifest = await readManifest(name);
  if (!manifest) return;
  await SecureStore.deleteItemAsync(manifestKey(name), OPTIONS);
  await deletePieces(name, manifest);
}
