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

type Pieces = { generation: number; pieces: number };

// `stale` names every set of pieces that is not the current state: one being
// written, one replaced, one a save left unfinished. It is written before
// the pieces it names, so a save or a delete that was cut short at any point
// leaves a record of what is still to be deleted.
type Manifest = { current: Pieces | null; stale: Pieces[] };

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

function isPieces(value: unknown): value is Pieces {
  if (typeof value !== "object" || value === null) return false;
  const { generation, pieces } = value as Partial<Pieces>;
  return Number.isSafeInteger(generation) && Number.isSafeInteger(pieces) && generation! >= 0 && pieces! >= 0;
}

// The manifest is the only record of which pieces exist: generations have no
// upper bound and secure storage cannot list its keys, so pieces it no longer
// names cannot be found. An unreadable one is therefore an error, never "no
// state", or a save or delete would report success and leave keys behind.
async function readManifest(name: string): Promise<Manifest | null> {
  const stored = await SecureStore.getItemAsync(manifestKey(name), OPTIONS);
  if (stored === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    parsed = null;
  }
  if (typeof parsed === "object" && parsed !== null) {
    const { current, stale } = parsed as Partial<Manifest>;
    if ((current === null || isPieces(current)) && Array.isArray(stale) && stale.every(isPieces)) {
      return { current, stale };
    }
  }
  throw new Error(`The saved MLS state "${name}" has an unreadable manifest.`);
}

async function writeManifest(name: string, manifest: Manifest): Promise<void> {
  await SecureStore.setItemAsync(manifestKey(name), JSON.stringify(manifest), OPTIONS);
}

async function deletePieces(name: string, sets: readonly Pieces[]): Promise<void> {
  for (const { generation, pieces } of sets) {
    for (let piece = 0; piece < pieces; piece++) {
      await SecureStore.deleteItemAsync(pieceKey(name, generation, piece), OPTIONS);
    }
  }
}

// Two calls for one name that overlapped would both work from the same
// manifest and mix their pieces, so each waits for the one before it.
const turns = new Map<string, Promise<void>>();

function inTurn<T>(name: string, work: () => Promise<T>): Promise<T> {
  checked(name);
  const result = (turns.get(name) ?? Promise.resolve()).then(work);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  turns.set(name, settled);
  void settled.then(() => {
    if (turns.get(name) === settled) turns.delete(name);
  });
  return result;
}

/**
 * Saves a device's exported state under `name`. The new pieces are written
 * beside the old ones and only then made current, so a save cut short leaves
 * the state saved before it readable.
 */
export async function saveState(name: string, state: Uint8Array): Promise<void> {
  return inTurn(name, async () => {
    const previous = (await readManifest(name)) ?? { current: null, stale: [] };
    const known = previous.current ? [previous.current, ...previous.stale] : previous.stale;
    const text = toBase64(state);
    const next: Pieces = {
      generation: known.reduce((highest, set) => Math.max(highest, set.generation), -1) + 1,
      pieces: Math.ceil(text.length / PIECE_LENGTH),
    };
    await writeManifest(name, { current: previous.current, stale: [...previous.stale, next] });
    for (let piece = 0; piece < next.pieces; piece++) {
      const part = text.slice(piece * PIECE_LENGTH, (piece + 1) * PIECE_LENGTH);
      await SecureStore.setItemAsync(pieceKey(name, next.generation, piece), part, OPTIONS);
    }
    await writeManifest(name, { current: next, stale: known });
    if (known.length === 0) return;
    await deletePieces(name, known);
    await writeManifest(name, { current: next, stale: [] });
  });
}

/**
 * The state saved under `name`, or null when none is saved or a piece of it is
 * missing. Throws when its manifest is unreadable, as saveState and deleteState do.
 */
export async function loadState(name: string): Promise<Uint8Array | null> {
  return inTurn(name, async () => {
    const current = (await readManifest(name))?.current;
    if (!current) return null;
    let text = "";
    for (let piece = 0; piece < current.pieces; piece++) {
      const part = await SecureStore.getItemAsync(pieceKey(name, current.generation, piece), OPTIONS);
      if (part === null) return null;
      text += part;
    }
    return fromBase64(text);
  });
}

/** Deletes the state saved under `name`, and whatever a save that was cut short left behind. */
export async function deleteState(name: string): Promise<void> {
  return inTurn(name, async () => {
    const manifest = await readManifest(name);
    if (!manifest) return;
    const sets = manifest.current ? [manifest.current, ...manifest.stale] : manifest.stale;
    // The state stops being readable before its pieces go, and the manifest
    // goes last: it is what tells a second try which pieces are still there.
    if (manifest.current) await writeManifest(name, { current: null, stale: sets });
    await deletePieces(name, sets);
    await SecureStore.deleteItemAsync(manifestKey(name), OPTIONS);
  });
}
