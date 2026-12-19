// The checks and measurements the test-only route runs on the device. Every
// device here lives in this one process, which is what lets a phone play a
// whole group; the texts are fixed strings, never anything a person typed.
import {
  addMembers,
  backupOpen,
  backupSeal,
  clearPendingCommit,
  closeDevice,
  createDevice,
  createGroup,
  createKeyPackages,
  createStoreKey,
  devicePublicKey,
  encrypt,
  groupMembers,
  joinFromWelcome,
  mergePendingCommit,
  MlsError,
  openDevice,
  processMessage,
  removeMembers,
  type DeviceHandle,
  type DeviceStore,
} from "./Two42Mls";
import { deleteState, loadState, saveState } from "./secureState";

export type ScenarioResult = { name: string; passed: boolean; failure?: string };

export type Measurements = {
  groupSize: number;
  buildGroupMs: number;
  addMs: number;
  addCommitBytes: number;
  welcomeBytes: number;
  processCommitMs: number;
  removeMs: number;
  removeCommitBytes: number;
  sendMs: number;
  messagePlaintextBytes: number;
  messageBytes: number;
  openMs: number;
  catchUpCommits: number;
  catchUpMessages: number;
  catchUpMs: number;
  secondDeviceJoinMs: number;
  /** A send and an opened message for a member whose state is an encrypted file. */
  storedSendMs: number;
  storedOpenMs: number;
  /** The store file of one member of the 50-member group. */
  storeBytes: number;
  /** 1 when the store key went through the keychain and back, 0 when this build has no keychain. */
  secureStorage: number;
  saveKeyMs: number;
  loadKeyMs: number;
  /** Sealing and opening a backup, Argon2id included, of `backupBytes` of history. */
  backupBytes: number;
  backupSealMs: number;
  backupOpenMs: number;
};

/**
 * `folder` is an empty folder for the scenarios' store files, which the
 * caller removes afterwards; `sizeOf` reads a file's size there. `noKeychain`
 * is true only in a build known to have no keychain, where the secure
 * storage step may report itself unavailable.
 */
export type Options = { noKeychain: boolean; folder: string; sizeOf?: (path: string) => number };

export type Report = { passed: boolean; scenarios: ScenarioResult[]; measurements: Partial<Measurements> };

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (value: Uint8Array) => new TextDecoder().decode(value);

function expect(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(what);
}

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const started = performance.now();
  const result = await work();
  return [result, performance.now() - started];
}

async function keyPackage(device: DeviceHandle): Promise<Uint8Array> {
  return (await createKeyPackages(device, 1))[0];
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

async function failsWith(code: MlsError["code"], work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return false;
  } catch (error) {
    return error instanceof MlsError && error.code === code;
  }
}

/** An add the server accepted: staged, then merged. */
async function addAndMerge(
  device: DeviceHandle,
  group: Uint8Array,
  keyPackages: Uint8Array[],
): Promise<{ commit: Uint8Array; welcome: Uint8Array }> {
  const staged = await addMembers(device, group, keyPackages);
  await mergePendingCommit(device, group, staged.commit);
  return staged;
}

async function failsToOpen(device: DeviceHandle, group: Uint8Array, message: Uint8Array): Promise<boolean> {
  try {
    await processMessage(device, group, message);
    return false;
  } catch (error) {
    return error instanceof MlsError && error.code === "invalid_message";
  }
}

type Create = (identity: string, store?: DeviceStore) => Promise<DeviceHandle>;
type Reopen = (store: DeviceStore) => Promise<DeviceHandle>;

/**
 * Runs a scenario with a `create` and a `reopen` that remember each device
 * they make, and closes them all when the scenario ends, passed or failed.
 * Closing a device a scenario already closed does nothing.
 */
async function withDevices(work: (create: Create, reopen: Reopen) => Promise<void>): Promise<void> {
  const made: DeviceHandle[] = [];
  try {
    await work(
      async (identity, store) => {
        const device = await createDevice(bytes(identity), store);
        made.push(device);
        return device;
      },
      async (store) => {
        const device = await openDevice(store);
        made.push(device);
        return device;
      },
    );
  } finally {
    // One close that fails must not leave the rest open.
    for (const device of made) await closeDevice(device).catch(() => undefined);
  }
}

/** `size` devices in one group: the first created it and added the rest in one commit. */
async function groupOf(create: Create, group: Uint8Array, size: number, prefix: string): Promise<DeviceHandle[]> {
  const devices: DeviceHandle[] = [];
  for (let i = 0; i < size; i++) devices.push(await create(`${prefix}-${i}:phone`));
  await createGroup(devices[0], group);
  if (size > 1) {
    const keyPackages: Uint8Array[] = [];
    for (const device of devices.slice(1)) keyPackages.push(await keyPackage(device));
    const { welcome } = await addAndMerge(devices[0], group, keyPackages);
    for (const device of devices.slice(1)) await joinFromWelcome(device, welcome);
  }
  return devices;
}

async function exchange(): Promise<void> {
  const group = bytes("check-exchange");
  await withDevices(async (create) => {
    const [a, b] = await groupOf(create, group, 2, "exchange");
    const toB = await encrypt(a, group, bytes("hello from a"));
    expect(!text(toB).includes("hello from a"), "the message left as plain text");
    const opened = await processMessage(b, group, toB);
    expect(opened.kind === "application" && text(opened.plaintext) === "hello from a", "b did not open a's message");
    expect(text(opened.senderIdentity) === "exchange-0:phone", "the sender was not a");

    const toA = await encrypt(b, group, bytes("hello from b"));
    expect(text((await processMessage(a, group, toA)).plaintext) === "hello from b", "a did not open b's message");

    const sent = await encrypt(a, group, bytes("do not change me"));
    for (const position of [sent.length - 1, Math.floor(sent.length / 2), sent.length - 20]) {
      const tampered = sent.slice();
      tampered[position] ^= 1;
      expect(await failsToOpen(b, group, tampered), "a changed message still opened");
    }
    expect(await failsToOpen(b, group, sent.slice(0, sent.length - 4)), "a shortened message still opened");
    expect(text((await processMessage(b, group, sent)).plaintext) === "do not change me", "the real message did not open");
  });
}

const ROUNDS = 5;

async function fiftyMembers(measurements: Partial<Measurements>, options: Options): Promise<void> {
  const group = bytes("check-fifty");
  await withDevices(async (create, reopen) => {
    const [devices, buildGroupMs] = await timed(() => groupOf(create, group, 50, "fifty"));
    expect((await groupMembers(devices[0], group)).length === 50, "the group does not have 50 members");
    const add: number[] = [];
    const commit: number[] = [];
    const remove: number[] = [];
    const send: number[] = [];
    const open: number[] = [];
    const plaintext = bytes("m".repeat(200));
    for (let round = 0; round < ROUNDS; round++) {
      const identity = `fifty-new-${round}:phone`;
      const newcomer = await create(identity);
      const newcomerKeyPackage = await keyPackage(newcomer);
      const added = await timed(() => addMembers(devices[0], group, [newcomerKeyPackage]));
      add.push(added[1]);
      measurements.addCommitBytes = added[0].commit.length;
      measurements.welcomeBytes = added[0].welcome.length;
      await mergePendingCommit(devices[0], group, added[0].commit);
      const processed = await timed(() => processMessage(devices[1], group, added[0].commit));
      expect(processed[0].kind === "commit", "a member did not apply the add");
      commit.push(processed[1]);
      for (const device of devices.slice(2)) await processMessage(device, group, added[0].commit);
      await joinFromWelcome(newcomer, added[0].welcome);
      expect((await groupMembers(newcomer, group)).length === 51, "the new member does not see 51 members");

      const removed = await timed(() => removeMembers(devices[0], group, [bytes(identity)]));
      remove.push(removed[1]);
      measurements.removeCommitBytes = removed[0].commit.length;
      await mergePendingCommit(devices[0], group, removed[0].commit);
      for (const device of devices.slice(1)) await processMessage(device, group, removed[0].commit);
      expect((await processMessage(newcomer, group, removed[0].commit)).kind === "removed", "the removed member was not told");

      const sent = await timed(() => encrypt(devices[7], group, plaintext));
      send.push(sent[1]);
      measurements.messageBytes = sent[0].length;
      const opened = await timed(() => processMessage(devices[1], group, sent[0]));
      expect(
        opened[0].kind === "application" &&
          opened[0].plaintext.length === plaintext.length &&
          opened[0].plaintext.every((byte, at) => byte === plaintext[at]),
        "a member did not open the message",
      );
      open.push(opened[1]);
      expect(await failsToOpen(newcomer, group, sent[0]), "a removed member opened a later message");
      for (const device of [devices[0], ...devices.slice(2, 7), ...devices.slice(8)]) {
        await processMessage(device, group, sent[0]);
      }
      await closeDevice(newcomer);
    }
    Object.assign(measurements, {
      groupSize: 50,
      buildGroupMs,
      addMs: median(add),
      processCommitMs: median(commit),
      removeMs: median(remove),
      sendMs: median(send),
      messagePlaintextBytes: plaintext.length,
      openMs: median(open),
    } satisfies Partial<Measurements>);

    // One more member, whose state is an encrypted file as the app's is.
    const store = { path: `${options.folder}/fifty.store`, key: await createStoreKey() };
    const stored = await create("fifty-stored:phone", store);
    const joining = await addAndMerge(devices[0], group, [await keyPackage(stored)]);
    await processMessage(devices[1], group, joining.commit);
    await joinFromWelcome(stored, joining.welcome);
    const storedSend: number[] = [];
    const storedOpen: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const sent = await timed(() => encrypt(stored, group, plaintext));
      storedSend.push(sent[1]);
      await processMessage(devices[1], group, sent[0]);
      const reply = await encrypt(devices[1], group, plaintext);
      const opened = await timed(() => processMessage(stored, group, reply));
      expect(opened[0].kind === "application", "the member with a store did not open a message");
      storedOpen.push(opened[1]);
    }
    Object.assign(measurements, {
      storedSendMs: median(storedSend),
      storedOpenMs: median(storedOpen),
    } satisfies Partial<Measurements>);

    await closeDevice(stored);
    if (options.sizeOf) measurements.storeBytes = options.sizeOf(store.path);
    const restored = await reopen(store);
    const after = await encrypt(devices[0], group, bytes("after the restart"));
    expect(text((await processMessage(restored, group, after)).plaintext) === "after the restart", "the reopened device did not open a message");
    await keepInSecureStorage(store.key, measurements, options.noKeychain);
  });
}

/**
 * The store key through the keychain and back. iOS gives an unsigned app no
 * keychain, so in the unsigned simulator build alone a failed first write is
 * reported as secure storage unavailable; in any other build it fails the
 * scenario.
 */
async function keepInSecureStorage(
  key: Uint8Array,
  measurements: Partial<Measurements>,
  noKeychain: boolean,
): Promise<void> {
  if (noKeychain) {
    try {
      await saveState("check-probe", new Uint8Array([1]));
    } catch {
      measurements.secureStorage = 0;
      return;
    }
    await deleteState("check-probe");
  }
  const [, saveKeyMs] = await timed(() => saveState("check", key));
  const [loaded, loadKeyMs] = await timed(() => loadState("check"));
  await deleteState("check");
  Object.assign(measurements, { secureStorage: 1, saveKeyMs, loadKeyMs });
  expect(loaded !== null && loaded.length === key.length && loaded.every((byte, at) => byte === key[at]), "the saved key did not come back");
  expect((await loadState("check")) === null, "the deleted key is still saved");
}

const CATCH_UP_COMMITS = 20;
const MESSAGES_PER_COMMIT = 10;

async function offlineCatchUp(measurements: Partial<Measurements>): Promise<void> {
  const group = bytes("check-offline");
  await withDevices(async (create) => {
    const [a, b, offline] = await groupOf(create, group, 3, "offline");
    const late: DeviceHandle[] = [];
    const queue: { kind: "commit" | "application"; plaintext: string; message: Uint8Array }[] = [];
    for (let round = 0; round < CATCH_UP_COMMITS; round++) {
      const newcomer = await create(`offline-late-${round}:phone`);
      const { commit, welcome } = await addAndMerge(a, group, [await keyPackage(newcomer)]);
      for (const device of [b, ...late]) await processMessage(device, group, commit);
      await joinFromWelcome(newcomer, welcome);
      late.push(newcomer);
      queue.push({ kind: "commit", plaintext: "", message: commit });
      for (let n = 0; n < MESSAGES_PER_COMMIT; n++) {
        const [sender, reader] = n % 2 === 0 ? [a, b] : [b, a];
        const plaintext = `round ${round} message ${n}`;
        const message = await encrypt(sender, group, bytes(plaintext));
        await processMessage(reader, group, message);
        queue.push({ kind: "application", plaintext, message });
      }
    }
    expect(await failsToOpen(offline, group, queue[queue.length - 1].message), "a message opened before the commits ahead of it");

    const started = performance.now();
    let epoch = 0n;
    for (const item of queue) {
      const opened = await processMessage(offline, group, item.message);
      expect(opened.kind === item.kind && text(opened.plaintext) === item.plaintext, "the queue did not open in order");
      expect(opened.epoch >= epoch, "the epoch went backwards");
      epoch = opened.epoch;
    }
    Object.assign(measurements, {
      catchUpCommits: CATCH_UP_COMMITS,
      catchUpMessages: CATCH_UP_COMMITS * MESSAGES_PER_COMMIT,
      catchUpMs: performance.now() - started,
    } satisfies Partial<Measurements>);
    expect((await groupMembers(offline, group)).length === 3 + CATCH_UP_COMMITS, "the device missed a member");

    const reply = await encrypt(offline, group, bytes("caught up"));
    expect(text((await processMessage(a, group, reply)).plaintext) === "caught up", "the group did not open the reply");
    expect(text((await processMessage(late[late.length - 1], group, reply)).plaintext) === "caught up", "the newest member did not open the reply");
  });
}

async function secondDevice(measurements: Partial<Measurements>): Promise<void> {
  const group = bytes("check-devices");
  await withDevices(async (create) => {
    const anaPhone = await create("ana:phone");
    const benPhone = await create("ben:phone");
    const anaTablet = await create("ana:tablet");
    await createGroup(anaPhone, group);
    const first = await addAndMerge(anaPhone, group, [await keyPackage(benPhone)]);
    await joinFromWelcome(benPhone, first.welcome);

    const tabletKeyPackage = await keyPackage(anaTablet);
    const [, joinMs] = await timed(async () => {
      const { commit, welcome } = await addAndMerge(benPhone, group, [tabletKeyPackage]);
      await processMessage(anaPhone, group, commit);
      await joinFromWelcome(anaTablet, welcome);
    });
    measurements.secondDeviceJoinMs = joinMs;

    const members = (await groupMembers(anaTablet, group)).map(text).sort();
    expect(members.join(",") === "ana:phone,ana:tablet,ben:phone", "the group is not two devices of one person and one of another");

    const toBoth = await encrypt(benPhone, group, bytes("to both devices"));
    for (const device of [anaPhone, anaTablet]) {
      expect(text((await processMessage(device, group, toBoth)).plaintext) === "to both devices", "one of the person's devices did not open the message");
    }
    const fromTablet = await processMessage(anaPhone, group, await encrypt(anaTablet, group, bytes("from the tablet")));
    expect(text(fromTablet.plaintext) === "from the tablet" && text(fromTablet.senderIdentity) === "ana:tablet", "the phone did not open the tablet's message");
  });
}

async function refusedChange(folder: string): Promise<void> {
  const group = bytes("check-refused");
  await withDevices(async (create, reopen) => {
    const store = { path: `${folder}/refused.store`, key: await createStoreKey() };
    const a = await create("refused-0:phone", store);
    const b = await create("refused-1:phone");
    const c = await create("refused-2:phone");
    await createGroup(a, group);
    const first = await addAndMerge(a, group, [await keyPackage(b), await keyPackage(c)]);
    await joinFromWelcome(b, first.welcome);
    await joinFromWelcome(c, first.welcome);

    // Both stage in the same epoch. The server stores b's and refuses a's.
    const late = await create("refused-late:phone");
    const won = await addMembers(b, group, [await keyPackage(late)]);
    const refused = await removeMembers(a, group, [bytes("refused-2:phone")]);
    expect((await groupMembers(a, group)).length === 3, "a staged removal changed the group before it was merged");
    expect(await failsWith("pending_commit", () => encrypt(a, group, bytes("too early"))), "a message was sent over a staged commit");
    await mergePendingCommit(b, group, won.commit);
    await clearPendingCommit(a, group, refused.commit);
    expect(await failsWith("no_pending_commit", () => mergePendingCommit(a, group, refused.commit)), "the refused commit was still staged");
    expect((await processMessage(a, group, won.commit)).kind === "commit", "the device did not apply the commit that won");
    await processMessage(c, group, won.commit);
    await joinFromWelcome(late, won.welcome);
    expect((await groupMembers(a, group)).length === 4, "the device does not see the member the winning commit added");

    const fromB = await encrypt(b, group, bytes("after the refusal"));
    expect(text((await processMessage(a, group, fromB)).plaintext) === "after the refusal", "the device did not open a message after the refusal");
    const fromA = await encrypt(a, group, bytes("still here"));
    for (const device of [b, c, late]) {
      expect(text((await processMessage(device, group, fromA)).plaintext) === "still here", "the group did not open the device's next message");
    }

    // The same change again, and the app stops before it hears the answer.
    // The commit comes back in the catch-up after the restart and is merged.
    const again = await removeMembers(a, group, [bytes("refused-2:phone")]);
    await closeDevice(a);
    const restarted = await reopen(store);
    expect((await groupMembers(restarted, group)).length === 4, "a staged removal changed the group across a restart");
    const merged = await processMessage(restarted, group, again.commit);
    expect(merged.kind === "own" && (await groupMembers(restarted, group)).length === 3, "the device did not merge its own commit when it came back");
    await processMessage(b, group, again.commit);
    expect((await processMessage(c, group, again.commit)).kind === "removed", "the removed member was not told");
    const last = await encrypt(restarted, group, bytes("settled"));
    expect(text((await processMessage(b, group, last)).plaintext) === "settled", "the group did not open a message after the merge");
  });
}

async function separateConversations(folder: string): Promise<void> {
  const [one, two] = [bytes("check-separate-one"), bytes("check-separate-two")];
  await withDevices(async (create, reopen) => {
    const store = { path: `${folder}/separate.store`, key: await createStoreKey() };
    const a = await create("separate-0:phone", store);
    const b = await create("separate-1:phone");
    for (const group of [one, two]) {
      await createGroup(a, group);
      const { welcome } = await addAndMerge(a, group, [await keyPackage(b)]);
      await joinFromWelcome(b, welcome);
    }
    expect(await failsWith("store_in_use", () => openDevice(store)), "one store opened as two devices");

    // Only the first conversation is used before the restart; both carry on
    // after it from what was saved for each.
    const sent = await encrypt(a, one, bytes("before the restart"));
    expect(text((await processMessage(b, one, sent)).plaintext) === "before the restart", "the message did not open");
    const publicKey = await devicePublicKey(a);
    expect(publicKey.length === 32 && !same(publicKey, await devicePublicKey(b)), "the device has no public key of its own");
    await closeDevice(a);

    const wrongKey = { path: store.path, key: await createStoreKey() };
    expect(await failsWith("invalid_state", () => openDevice(wrongKey)), "the store opened with another key");
    expect(await failsWith("store_exists", () => createDevice(bytes("separate-2:phone"), store)), "a second device was made in the store");

    const restarted = await reopen(store);
    expect(same(await devicePublicKey(restarted), publicKey), "the device's public key changed across the restart");
    for (const [group, words] of [[one, "to the first"], [two, "to the second"]] as const) {
      const message = await encrypt(b, group, bytes(words));
      expect(text((await processMessage(restarted, group, message)).plaintext) === words, "a conversation did not carry on after the restart");
      const reply = await encrypt(restarted, group, bytes(`reply ${words}`));
      expect(text((await processMessage(b, group, reply)).plaintext) === `reply ${words}`, "a reply did not open after the restart");
    }
  });
}

async function backup(measurements: Partial<Measurements>): Promise<void> {
  const key = new TextEncoder().encode("ABCDEFGHJKMNPQRSTVWXYZ23");
  const history = new TextEncoder().encode(JSON.stringify({ v: 1, conversations: Array.from({ length: 2000 }, (_, n) => ({ n, text: "A message of ordinary length." })) }));
  const [sealed, sealMs] = await timed(() => backupSeal(key, history));
  const [opened, openMs] = await timed(() => backupOpen(key, sealed));
  if (!same(opened, history)) throw new Error("the backup opened to something else");
  if (!(await failsWith("wrong_key", () => backupOpen(new TextEncoder().encode("ABCDEFGHJKMNPQRSTVWXYZ24"), sealed)))) {
    throw new Error("another key opened the backup");
  }
  measurements.backupBytes = history.length;
  measurements.backupSealMs = sealMs;
  measurements.backupOpenMs = openMs;
}

/**
 * Runs every scenario. A failure is reported by its fixed description, never
 * with message bytes.
 */
export async function runScenarios(options: Options): Promise<Report> {
  const measurements: Partial<Measurements> = {};
  const scenarios: ScenarioResult[] = [];
  const run = async (name: string, work: () => Promise<void>) => {
    try {
      await work();
      scenarios.push({ name, passed: true });
    } catch (error) {
      scenarios.push({ name, passed: false, failure: error instanceof Error ? error.message : "unknown" });
    }
  };
  await run("Two devices exchange messages; a changed one fails", exchange);
  await run("A 50-member group adds, removes and sends", () => fiftyMembers(measurements, options));
  await run("An offline device catches up in order", () => offlineCatchUp(measurements));
  await run("A second device of one person joins as a member", () => secondDevice(measurements));
  await run("A change the server refuses is taken back", () => refusedChange(options.folder));
  await run("Each conversation's state is saved on its own", () => separateConversations(options.folder));
  await run("A backup opens with its key and with no other", () => backup(measurements));
  return { passed: scenarios.every((scenario) => scenario.passed), scenarios, measurements };
}
