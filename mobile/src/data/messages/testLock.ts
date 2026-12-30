import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

import type { LockOpened, NativeLock } from "../../../modules/two42-lock";

import type { memoryFolder } from "./files";

type Answer = "ok" | "declined" | "interrupted" | "failed";

/**
 * The lock module for unit tests, on the phone's memory folder. Files are sealed with a key that only
 * this object holds, as the phone's security hardware does, so a test that searches the folder and the
 * keychain sees what an ordinary read of them would. `stores` are the open-able MLS stores by path.
 */
export function fakeLock<Store extends { open: boolean }>(folder: ReturnType<typeof memoryFolder>, stores: Map<string, Store>) {
  const passcode: { value: "set" | "none" | "unknown" } = { value: "set" };
  /** What the person does at each prompt; past the end of the list they pass it. */
  const answers: Answer[] = [];
  const prompts: { profileId: string; reason: string }[] = [];
  /** While set, the prompt stays up until it settles. */
  const hold: { value: Promise<void> | null } = { value: null };
  /** While set, `lock` or `finish` fails as it would with no space left, or `finish` once the lock has gone. */
  const fails: { lock: boolean; finish: boolean; finished: boolean } = { lock: false, finish: false, finished: false };
  /** While true, the phone can't tell whether a lock's key is still there. */
  const unclear: { value: boolean } = { value: false };
  const enclave = new Map<string, Buffer>();
  const sealedStores = new Map<string, Map<string, Store>>();
  const staged = new Map<string, Record<string, string>>();
  const sealedAt = (id: string) => `locks/${id}/sealed`;
  const lockedAtOf = (id: string) => (JSON.parse(folder.files.get(`locks/${id}/record.json`)!) as { lockedAt: string }).lockedAt;
  const keyGone = (id: string) => folder.files.has(sealedAt(id)) && !enclave.has(id);

  const native: NativeLock = {
    passcode: async () => passcode.value,
    async lock(id, lockedAt, keys) {
      if (folder.files.has(sealedAt(id))) throw Object.assign(new Error("locked"), { code: "already_locked" });
      if (passcode.value !== "set") throw Object.assign(new Error("passcode"), { code: "no_passcode" });
      if (fails.lock) throw Object.assign(new Error("space"), { code: "no_space" });
      const mine = [...stores].filter(([path]) => path.startsWith(`${folder.root()}/${id}/`));
      if (mine.some(([, store]) => store.open)) throw Object.assign(new Error("open"), { code: "store_open" });
      const files = Object.fromEntries([...folder.files].filter(([name]) => name.startsWith(`${id}/`)));
      const key = randomBytes(32);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(`${id}|${lockedAt}`));
      const body = Buffer.concat([cipher.update(JSON.stringify({ files, keys })), cipher.final()]);
      folder.files.set(sealedAt(id), Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64"));
      folder.files.set(`locks/${id}/record.json`, JSON.stringify({ lockedAt }));
      enclave.set(id, key);
      sealedStores.set(id, new Map(mine));
    },
    async state(id) {
      if (!folder.files.has(sealedAt(id))) return { state: "none" };
      if (unclear.value) return { state: "unknown", lockedAt: lockedAtOf(id) };
      return { state: keyGone(id) ? "keyGone" : "locked", lockedAt: lockedAtOf(id) };
    },
    async open(id, reason): Promise<LockOpened> {
      if (keyGone(id)) return { result: "keyGone" };
      prompts.push({ profileId: id, reason });
      await hold.value;
      const answer = answers.shift() ?? "ok";
      if (answer === "failed") return { result: "failed", code: "test" };
      if (answer !== "ok") return { result: answer };
      const bytes = Buffer.from(folder.files.get(sealedAt(id))!, "base64");
      const decipher = createDecipheriv("aes-256-gcm", enclave.get(id)!, bytes.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(`${id}|${lockedAtOf(id)}`))
        .setAuthTag(bytes.subarray(-16));
      try {
        const opened = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString()) as {
          files: Record<string, string>;
          keys: Record<string, string>;
        };
        staged.set(id, opened.files);
        return { result: "ok", keys: opened.keys };
      } catch {
        return { result: "failed", code: "changed" };
      }
    },
    async finish(id) {
      if (fails.finish) throw Object.assign(new Error("space"), { code: "no_space" });
      for (const [name, text] of Object.entries(staged.get(id) ?? {})) folder.files.set(name, text);
      for (const [path, store] of sealedStores.get(id) ?? []) stores.set(path, store);
      await native.forget(id);
      if (fails.finished) throw Object.assign(new Error("late"), { code: "test" });
    },
    async tidy(id) {
      staged.delete(id);
    },
    async forget(id) {
      staged.delete(id);
      sealedStores.delete(id);
      enclave.delete(id);
      for (const name of [...folder.files.keys()]) if (name.startsWith(`locks/${id}/`)) folder.files.delete(name);
    },
  };

  return {
    native,
    passcode,
    answers,
    prompts,
    hold,
    fails,
    unclear,
    /** iOS deletes every key it guards with the passcode when the passcode is removed. */
    removePasscode() {
      passcode.value = "none";
      enclave.clear();
    },
  };
}
