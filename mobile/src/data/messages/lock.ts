import { logWarn } from "@/log";
import type { MessageShare } from "@/push/messageShare";

import type { NativeLock } from "../../../modules/two42-lock";
import { fromBase64, toBase64 } from "../../../modules/two42-mls/src/wire";

import { backupKeyIdName, backupKeyName } from "./backup";
import { isUuid } from "./content";
import { mlsCode, storeKeyName, type Mls } from "./device";
import { createMessageFiles, type Folder } from "./files";
import { MESSAGES_ROUTE, type MessagesServer } from "./server";
import type { SignInAnswer } from "./signInState";
import type { MessagesNotice, SignOutChoice } from "./types";

/** Locked messages can't be opened this long after they were locked. */
export const LOCK_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

/** The reason iOS shows with its prompt. */
export const OPEN_REASON = "Open your messages on this phone.";

/** The sign-in kept in the phone's keychain. `unreadable` decides nothing: it never means that a sign-in ended. */
export type SavedSession = { userId: string; sessionId: string | null } | "none" | "unreadable";

/**
 * What the phone keeps about one person's messages outside the lock, so nothing in it is secret.
 * `url`: the server the ids are from. `seen`: the clock when the lock was last looked at, null before
 * the first look. `passed`: the time counted between looks, so a clock set back doesn't take off
 * what was already counted. `asked`: the sign-in that already answered the prompt. `deleting`: a
 * delete that must finish. `held`: whether what is locked, or is being deleted, had messages.
 * `stale`: devices the server may still hold and this phone no longer is. `notNowOnHome` and `fresh`:
 * the person's answers to the offers to restore, kept here while their backup record is gone.
 */
type LockRecord = {
  url: string;
  deviceId: string | null;
  sessionId: string | null;
  held: boolean;
  seen: number | null;
  passed: number;
  asked: string | null;
  deleting: boolean;
  notice: MessagesNotice | null;
  warningDismissed: boolean;
  stale: string[];
  notNowOnHome: boolean;
  fresh: boolean;
};

const LOCKS = "locks";
const recordFile = (profileId: string) => `${LOCKS}/${profileId}.json`;
/** Stands for a sign-in whose id the phone couldn't read. */
const NO_ID = "none";
const text = (value: unknown) => (typeof value === "string" ? value : null);

function parseRecord(raw: string | null, url: string): LockRecord {
  let r: Partial<Record<keyof LockRecord, unknown>> = {};
  try {
    r = (raw ? JSON.parse(raw) : {}) as typeof r;
  } catch {
    // Read as empty: without the sign-in's id the server is never told to call it ended.
  }
  return {
    url: text(r.url) ?? url,
    deviceId: isUuid(r.deviceId) ? r.deviceId : null,
    sessionId: isUuid(r.sessionId) ? r.sessionId : null,
    held: r.held === true,
    seen: typeof r.seen === "number" ? r.seen : null,
    passed: typeof r.passed === "number" ? r.passed : 0,
    asked: text(r.asked),
    deleting: r.deleting === true,
    notice: r.notice === "noPasscode" || r.notice === "passcodeRemoved" || r.notice === "expired" ? r.notice : null,
    warningDismissed: r.warningDismissed === true,
    stale: Array.isArray(r.stale) ? r.stale.filter(isUuid) : [],
    notNowOnHome: r.notNowOnHome === true,
    fresh: r.fresh === true,
  };
}

export type KeeperDeps = {
  native: NativeLock;
  mls: Mls;
  folder: Folder;
  server: Pick<MessagesServer, "removeDevice" | "setSignedOut" | "signedInAs">;
  share: MessageShare | null;
  /** Takes the notifications already showing off the phone: they can hold a message and who sent it. Never fails. */
  dismissNotifications: () => Promise<void>;
  /** The sign-in saved on this phone, read again each time. */
  saved: () => Promise<SavedSession>;
  /** Asks the server, without a sign-in, whether this one still exists. */
  signInState: (profileId: string, sessionId: string | null) => Promise<SignInAnswer>;
  url: string;
  now: () => Date;
  /** Ends the person's Messages in this app, after the setup `before`; `flush` stores a waiting backup first. */
  close: (profileId: string, before: Promise<unknown> | null, flush: boolean) => Promise<void>;
  /** The setup running for the person as this is asked. */
  opening: (profileId: string) => Promise<unknown> | null;
};

export type Keeper = ReturnType<typeof createKeeper>;

/**
 * Decides when a person's messages are locked, opened and deleted on this phone. Each person's steps
 * run one after another. Nothing is deleted on a failed or unclear answer, from the phone or the server.
 */
export function createKeeper(deps: KeeperDeps) {
  const { native, mls, folder, server, share } = deps;
  const turns = new Map<string, Promise<unknown>>();
  const writes = new Map<string, Promise<unknown>>();
  /** People whose messages are being locked or deleted now. */
  const leaving = new Map<string, number>();
  /** The sign-in each person signed out of by hand here, so nothing sets Messages up again before it has gone. */
  const ended = new Map<string, string>();
  let sweeping: Promise<void> | null = null;
  let again = false;

  function after<T>(queue: Map<string, Promise<unknown>>, id: string, work: () => Promise<T>): Promise<T> {
    const run = (queue.get(id) ?? Promise.resolve()).then(work);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    queue.set(id, settled);
    void settled.then(() => {
      if (queue.get(id) === settled) queue.delete(id);
    });
    return run;
  }
  const turn = <T>(id: string, work: () => Promise<T>) => after(turns, id, work);

  /** As a turn that takes the person's messages away, once their setup already running has finished. */
  function leave<T>(id: string, work: (before: Promise<unknown> | null) => Promise<T>): Promise<T> {
    // Asked now: a setup that starts later waits for this turn, so waiting for it here would never end.
    const before = deps.opening(id);
    leaving.set(id, (leaving.get(id) ?? 0) + 1);
    return turn(id, () => work(before)).finally(() => {
      const left = (leaving.get(id) ?? 1) - 1;
      if (left > 0) leaving.set(id, left);
      else leaving.delete(id);
    });
  }

  function warn(what: string, error: unknown, step: string): void {
    logWarn(what, { code: mlsCode(error) }, { route: MESSAGES_ROUTE, step });
  }

  const read = async (id: string) => parseRecord(await folder.read(recordFile(id)), deps.url);

  /** Changes the record, in turn with every other change to it. */
  function update(id: string, change: (record: LockRecord) => Partial<LockRecord>): Promise<LockRecord> {
    return after(writes, id, async () => {
      const raw = await folder.read(recordFile(id));
      const record = parseRecord(raw, deps.url);
      const next = { ...record, ...change(record) };
      const written = JSON.stringify(next);
      if (written !== raw) await folder.write(recordFile(id), written);
      return next;
    });
  }

  const files = (id: string) => createMessageFiles(folder, id);

  async function hasFiles(id: string): Promise<boolean> {
    return (await folder.list(id)).length > 0 || ((await folder.sharedExists?.(id)) ?? false);
  }

  /** Whether the readable copy has a message in it; one that can't be read counts, so nothing is lost silently. */
  async function hasMessages(id: string): Promise<boolean> {
    const mine = files(id);
    for (const conversation of await mine.conversationIds()) {
      const file = await mine.conversation(conversation).catch(() => null);
      if (!file || file.messages.length > 0) return true;
    }
    return false;
  }

  /** Stops notifications opening for the person, leaving whoever else is signed in as they are. */
  async function unshare(id: string): Promise<void> {
    if (!share) return;
    const now = await deps.saved();
    await share.forget(id, now !== "none" && (now === "unreadable" || now.userId !== id));
  }

  const keyNames = (id: string) => [storeKeyName(id), backupKeyName(id), backupKeyIdName(id)];

  /** Deletes the readable copy and its keys. Each step runs even if another fails, so as little as possible stays. */
  async function wipe(id: string): Promise<void> {
    const results = await Promise.allSettled([files(id).wipe(), ...keyNames(id).map((name) => mls.deleteState(name)), native.tidy(id)]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  }

  /**
   * Deletes everything of the person's on this phone. What was decided is written first, so a delete cut
   * short is finished by the next sweep. `notice` is kept for them only if messages were lost; `gone`
   * keeps nothing at all, for an account that no longer exists. `answers` keeps what they said to the
   * offers to restore, for when no messages were lost: without it, the phone offers once more.
   */
  async function erase(id: string, why: { notice?: MessagesNotice; held?: boolean; gone?: boolean; answers?: boolean } = {}): Promise<void> {
    const device = await files(id).device().catch(() => null);
    const backup = why.answers ? await files(id).backupRecord().catch(() => null) : null;
    const record = await update(id, (r) => ({
      deleting: true,
      notice: why.gone ? null : why.notice && why.held ? why.notice : r.notice,
      stale: why.gone ? [] : [...new Set([...r.stale, ...[r.deviceId, device?.deviceId].filter((d) => d != null)])],
      deviceId: null,
      notNowOnHome: why.answers === true && (r.notNowOnHome || backup?.notNowOnHome === true),
      fresh: why.answers === true && (r.fresh || backup?.fresh === true),
    }));
    await unshare(id);
    await deleteAll(id, record);
  }

  async function deleteAll(id: string, record: LockRecord): Promise<void> {
    const results = await Promise.allSettled([native.forget(id), wipe(id)]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
    const stale = await removeStale(id, record.stale);
    if (!record.notice && stale.length === 0 && !record.notNowOnHome && !record.fresh) {
      await after(writes, id, () => folder.remove(recordFile(id)));
      return;
    }
    await update(id, () => ({ deleting: false, held: false, seen: null, passed: 0, asked: null, stale }));
  }

  /** Removes the devices from the server while this person is signed in, and returns those it may still hold. */
  async function removeStale(id: string, stale: string[]): Promise<string[]> {
    const left: string[] = [];
    for (const device of stale) {
      // As anyone else, the server would say it has no such device.
      const theirs = (await server.signedInAs().catch(() => null)) === id;
      if (!theirs || !(await server.removeDevice(device).catch(() => false))) left.push(device);
    }
    return left;
  }

  /** Seals what the phone holds, then deletes the readable copy. Never asks for anything. False when it couldn't be locked: nothing is deleted then. */
  async function lockNow(id: string): Promise<boolean> {
    try {
      const keys: Record<string, string> = {};
      for (const name of keyNames(id)) {
        const bytes = await mls.loadState(name);
        if (bytes) keys[name] = toBase64(bytes);
      }
      const held = await hasMessages(id);
      const device = await files(id).device();
      const at = deps.now();
      await update(id, (r) => ({ held, deviceId: device?.deviceId ?? r.deviceId, seen: at.getTime(), passed: 0, asked: null }));
      await native.lock(id, at.toISOString(), keys);
    } catch (error) {
      warn("Messages not locked", error, "lock");
      return false;
    }
    // The lock is what counts now; a readable copy left behind goes in the next sweep.
    await wipe(id).catch((error) => warn("Readable messages not deleted after locking", error, "lock_wipe"));
    return true;
  }

  /**
   * What is locked for the person now, after deleting what can never be opened: `locked` stays so until
   * they pass the prompt, `open` when nothing is, `unknown` when the phone can't tell. Asks for nothing.
   */
  async function settle(id: string): Promise<{ state: "open" | "unknown" } | { state: "locked"; lockedAt: string }> {
    const record = await read(id);
    if (record.deleting) await deleteAll(id, record);
    const { state, lockedAt } = await native.state(id);
    if (state === "none") return { state: "open" };
    if (state === "keyGone") {
      await erase(id, { notice: "passcodeRemoved", held: record.held });
      return { state: "open" };
    }
    const since = Date.parse(lockedAt ?? "");
    if (state !== "locked" || !lockedAt || Number.isNaN(since)) return { state: "unknown" };
    const now = deps.now().getTime();
    const { passed, held } = await update(id, (r) => ({ seen: now, passed: r.passed + Math.max(0, now - (r.seen ?? since)) }));
    if (Math.max(passed, now - since) >= LOCK_DAYS_MS) {
      await erase(id, { notice: "expired", held });
      return { state: "open" };
    }
    // Locked before the readable copy was gone, or cut short while opening.
    await wipe(id);
    return { state: "locked", lockedAt };
  }

  /** Whether the person is still not the one signed in, read again just before anything is taken from them. */
  async function stillAway(id: string): Promise<boolean> {
    const now = await deps.saved();
    return now === "none" || (now !== "unreadable" && now.userId !== id);
  }

  async function ask(id: string): Promise<SignInAnswer> {
    const record = await read(id);
    return record.url === deps.url ? deps.signInState(id, record.sessionId) : "unclear";
  }

  /** Someone with messages here who isn't signed in: locks them, or on a phone with no passcode deletes them once the server says the sign-in ended. */
  async function away(id: string, before: Promise<unknown> | null): Promise<void> {
    if (!(await stillAway(id))) return;
    // Hidden from notifications before anything slow. Only while there is something to take away: the
    // notifications of whoever signed in after them stay on later runs.
    await unshare(id);
    if (await hasFiles(id)) await deps.dismissNotifications();
    await deps.close(id, before, false);
    const now = await settle(id);
    if (now.state === "unknown") return;
    if (now.state === "open" && (await hasFiles(id))) {
      const passcode = await native.passcode();
      if (passcode === "unknown" || !(await stillAway(id))) return;
      if (passcode === "none") {
        const answer = await ask(id);
        if (!(await stillAway(id))) return;
        if (answer === "no_account") return erase(id, { gone: true });
        if (answer !== "ended") return;
        // A passcode set while the server was asked locks the messages instead.
        const last = await native.passcode();
        if (last === "none") {
          const held = await hasMessages(id);
          if (!(await stillAway(id))) return;
          await erase(id, { notice: "noPasscode", held, answers: !held });
        } else if (last === "set") await lockNow(id);
        return;
      }
      // Even when it couldn't be locked, the account may be gone, and deleting needs no lock.
      await lockNow(id);
    }
    if ((await ask(id)) === "no_account" && (await stillAway(id))) await erase(id, { gone: true });
  }

  /** Everyone this phone holds anything for. */
  async function people(): Promise<string[]> {
    const names = [...(await folder.list("")), ...(await folder.list(LOCKS))];
    return [...new Set(names.map((name) => name.slice(0, 36)).filter(isUuid))];
  }

  async function sweepOnce(): Promise<void> {
    const now = await deps.saved();
    if (now === "unreadable") return;
    const current = now === "none" ? null : now;
    if (!current) {
      await share?.clear();
      await deps.dismissNotifications();
    }
    // The person signed in goes last: their turn may be waiting for a prompt.
    for (const id of await people()) {
      if (id !== current?.userId) await leave(id, (before) => away(id, before)).catch((error) => warn("Messages left as they were", error, "sweep"));
    }
    if (current) await turn(current.userId, () => present(current)).catch((error) => warn("Messages left as they were", error, "sweep"));
  }

  async function present({ userId, sessionId }: { userId: string; sessionId: string | null }): Promise<void> {
    await settle(userId);
    if (!(await hasFiles(userId)) && !(await folder.exists(recordFile(userId)))) return;
    const passcodeSet = (await native.passcode()) === "set";
    await update(userId, (r) => ({
      url: deps.url,
      sessionId,
      warningDismissed: r.warningDismissed && !passcodeSet,
    }));
  }

  async function sessionOf(id: string): Promise<string> {
    const now = await deps.saved();
    return typeof now === "object" && now.userId === id ? (now.sessionId ?? NO_ID) : NO_ID;
  }

  return {
    /** True while the person's messages are being locked or deleted, or once they signed out by hand. */
    leaving: (id: string) => leaving.has(id),

    /**
     * Whether Messages may open for the person now; old devices of this phone's go first, so they
     * don't count towards the five. The turn is taken as this is called.
     */
    enter: (id: string) =>
      turn(id, async (): Promise<boolean> => {
        const left = ended.get(id);
        if (left !== undefined) {
          const now = await deps.saved();
          if (typeof now !== "object" || now.userId !== id || (now.sessionId ?? NO_ID) === left) return false;
          ended.delete(id);
        }
        if ((await settle(id)).state !== "open") return false;
        const { stale } = await read(id);
        if (stale.length > 0) {
          const still = await removeStale(id, stale);
          await update(id, () => ({ stale: still }));
        }
        return true;
      }),

    /** After the person's device opened: puts back their answers to the offers to restore, and keeps what a later sweep needs. */
    async opened(id: string, deviceId: string): Promise<void> {
      const now = await deps.saved();
      const sessionId = typeof now === "object" && now.userId === id ? now.sessionId : null;
      const { notNowOnHome, fresh } = await read(id);
      if (notNowOnHome || fresh) {
        const backup = await files(id).backupRecord();
        await files(id).saveBackupRecord({
          ...backup,
          notNowOnHome: backup.notNowOnHome || notNowOnHome,
          ...(fresh && !backup.on && { decided: true, fresh: true }),
        });
      }
      await update(id, () => ({ url: deps.url, deviceId, sessionId, notNowOnHome: false, fresh: false }));
    },

    /**
     * Looks at everyone this phone holds messages for: on launch, on return to the front and on each
     * change of session. A sweep asked for while one runs follows it.
     */
    sweep(): Promise<void> {
      again = true;
      sweeping ??= (async () => {
        try {
          while (again) {
            again = false;
            await sweepOnce().catch((error) => warn("Messages not checked", error, "sweep"));
          }
        } finally {
          sweeping = null;
        }
      })();
      return sweeping;
    },

    /** What signing out by hand does to the person's messages on this phone; `none` when it holds none. */
    choice: (id: string) =>
      turn(id, async (): Promise<SignOutChoice> => {
        const now = await settle(id);
        const held = now.state === "open" ? await hasMessages(id) : (await read(id)).held;
        if (!held) return "none";
        return (await native.passcode()) === "none" ? "delete" : "lock";
      }),

    /**
     * Signing out by hand, while still signed in. `delete` once the person chose it or was told of it.
     * `keep` never deletes messages: they are locked, or with no passcode left for the sweep.
     */
    end: (id: string, how: "keep" | "delete") =>
      leave(id, async (before) => {
        await unshare(id);
        await deps.dismissNotifications();
        ended.set(id, await sessionOf(id));
        if (how === "delete") {
          // Written first, so a delete cut short is finished by the next sweep. Their own choice, so
          // there is nothing to tell them later.
          const device = await files(id).device().catch(() => null);
          await update(id, (r) => ({
            deleting: true,
            notice: null,
            stale: [...new Set([...r.stale, ...[r.deviceId, device?.deviceId].filter((d) => d != null)])],
          }));
        }
        await deps.close(id, before, true);
        if (how === "delete") return erase(id);
        const now = await settle(id);
        if (now.state === "open" && !(await hasMessages(id))) {
          await update(id, () => ({ notice: null }));
          return erase(id, { answers: true });
        }
        if (now.state === "open" && (await native.passcode()) === "set") await lockNow(id);
        // Told even when nothing could be locked: a later sweep locks with no sign-in left to tell the server with.
        const lockedAt = await native.state(id).then((s) => s.lockedAt, () => undefined);
        const { deviceId } = await read(id);
        if (deviceId) await server.setSignedOut(deviceId, lockedAt ?? deps.now().toISOString()).catch(() => false);
      }),

    /** Deletes everything, with the account. */
    forget: (id: string) =>
      leave(id, async (before) => {
        await unshare(id);
        await deps.dismissNotifications();
        ended.set(id, await sessionOf(id));
        await update(id, () => ({ deleting: true, notice: null }));
        await deps.close(id, before, false);
        await erase(id, { gone: true });
      }),

    /**
     * Opens what is locked. By itself it asks once for each sign-in; `tryAgain` always asks. Canceling
     * deletes nothing.
     */
    unlock: (id: string, tryAgain: boolean) =>
      turn(id, async (): Promise<{ state: "open" | "locked"; opened: boolean }> => {
        const now = await settle(id);
        if (now.state === "open") return { state: "open", opened: false };
        const locked = { state: "locked" as const, opened: false };
        if (now.state === "unknown" && !tryAgain) return locked;
        const session = await sessionOf(id);
        if (ended.get(id) === session || (!tryAgain && (await read(id)).asked === session)) return locked;
        const opened = await native.open(id, OPEN_REASON);
        if (opened.result === "keyGone") return { state: (await settle(id)).state === "open" ? "open" : "locked", opened: false };
        // A call or leaving the app isn't an answer, so the phone asks again when the person is back.
        if (opened.result === "interrupted") return locked;
        if (opened.result !== "ok") {
          if (opened.result === "failed") logWarn("Messages not opened", { code: opened.code }, { route: MESSAGES_ROUTE, step: "unlock" });
          await update(id, () => ({ asked: session }));
          return locked;
        }
        // They were signed out while the prompt was up.
        if (await stillAway(id)) {
          await native.tidy(id);
          return locked;
        }
        try {
          for (const [name, value] of Object.entries(opened.keys)) {
            const bytes = fromBase64(value);
            if (!bytes) throw new Error("A key came back unreadable");
            await mls.saveState(name, bytes);
          }
          await native.finish(id);
        } catch (error) {
          warn("Opened messages not put back", error, "unlock");
          // Only while the lock is still whole: once it has gone, the files put back are the only copy.
          if ((await native.state(id)).state !== "none") {
            await wipe(id).catch(() => undefined);
            await update(id, () => ({ asked: session }));
            return locked;
          }
        }
        const { deviceId } = await update(id, () => ({ held: false, seen: null, passed: 0, asked: null }));
        if (deviceId) await server.setSignedOut(deviceId, null).catch(() => false);
        return { state: "open", opened: true };
      }),

    /** Whether anything is locked for the person, without a prompt. */
    state: (id: string) => turn(id, async () => ((await settle(id)).state === "open" ? ("open" as const) : ("locked" as const))),

    /** The one-time notice waiting for the person, and whether to warn that this phone has no passcode. */
    async notices(id: string): Promise<{ notice: MessagesNotice | null; warn: boolean }> {
      const passcode = await native.passcode();
      const record = await read(id);
      if (passcode === "set" && record.warningDismissed) await update(id, () => ({ warningDismissed: false }));
      return { notice: record.notice, warn: passcode === "none" && !record.warningDismissed && (await hasMessages(id)) };
    },
    noticeShown: (id: string) => update(id, () => ({ notice: null })).then(() => undefined),
    dismissWarning: (id: string) => update(id, () => ({ warningDismissed: true })).then(() => undefined),
  };
}
