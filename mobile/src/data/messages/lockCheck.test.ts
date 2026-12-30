import { CHECK_PERSON, checkLock } from "../../../modules/two42-lock/src/check";

import { memoryFolder } from "./files";
import { fakeLock } from "./testLock";

describe("the lock's own check on a phone", () => {
  function parts() {
    const folder = memoryFolder();
    return { folder, lock: fakeLock(folder, new Map()) };
  }

  it("locks a file, opens it with one prompt and leaves nothing behind", async () => {
    const { folder, lock } = parts();
    await expect(checkLock(lock.native, folder, false)).resolves.toBe("opened");
    expect(lock.prompts).toHaveLength(1);
    expect([...folder.files.keys()].filter((name) => name.includes(CHECK_PERSON))).toEqual([]);
  });

  it("reads as unavailable, and never prompts, where no key can be made", async () => {
    const { folder, lock } = parts();
    lock.native.lock = async () => Promise.reject(new Error("no keychain"));
    await expect(checkLock(lock.native, folder, true)).resolves.toBe("unavailable");
    expect(lock.prompts).toEqual([]);
    await expect(checkLock(lock.native, folder, false)).rejects.toThrow("no keychain");
  });
});
