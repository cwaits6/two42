import type { NativeLock } from "./Two42Lock";

/** The messages folder's calls the check uses, from `two42-files`. */
export type CheckFolder = {
  prepare(folder: string): Promise<void>;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
};

/** Nobody's id, so no person's messages are in reach of the check. */
export const CHECK_PERSON = "00000000-0000-4000-8000-000000000001";
const FILE = `${CHECK_PERSON}/check.json`;
const TEXT = "kept";
const KEYS = { "check-key": "check-value" };

function expect(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(what);
}

/**
 * Locks one file and opens it again, which asks for Face ID, Touch ID or the passcode once. A phone with no
 * passcode, and an unsigned simulator build, which iOS gives no keychain, can't make the key: there it checks
 * that the refused lock left the readable file alone, and answers `unavailable`.
 */
export async function checkLock(lock: NativeLock, folder: CheckFolder, noKeychain: boolean): Promise<"opened" | "unavailable"> {
  await lock.forget(CHECK_PERSON);
  await folder.prepare(CHECK_PERSON);
  try {
    await folder.write(FILE, TEXT);
    expect((await lock.state(CHECK_PERSON)).state === "none", "an unused lock did not read as none");
    const locks = !noKeychain && (await lock.passcode()) === "set";
    try {
      await lock.lock(CHECK_PERSON, new Date().toISOString(), KEYS);
    } catch (error) {
      if (locks) throw error;
      expect((await folder.read(FILE)) === TEXT, "a refused lock changed the file");
      expect((await lock.state(CHECK_PERSON)).state === "none", "a refused lock left a lock behind");
      return "unavailable";
    }
    // Opening would wait for a prompt nobody can pass.
    if (!locks) return "unavailable";
    await folder.remove(CHECK_PERSON);
    expect((await lock.state(CHECK_PERSON)).state === "locked", "the lock did not read as locked");
    const opened = await lock.open(CHECK_PERSON, "Check the lock.");
    expect(opened.result === "ok", `the lock did not open: ${opened.result}`);
    expect(opened.keys["check-key"] === KEYS["check-key"], "the key did not come back");
    await lock.finish(CHECK_PERSON);
    expect((await folder.read(FILE)) === TEXT, "the file did not come back");
    expect((await lock.state(CHECK_PERSON)).state === "none", "the opened lock is still there");
    return "opened";
  } finally {
    await lock.forget(CHECK_PERSON);
    await folder.remove(CHECK_PERSON);
  }
}
