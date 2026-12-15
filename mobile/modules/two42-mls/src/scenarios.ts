// The checks and measurements the test-only route runs on the device. Every
// device here lives in this one process, which is what lets a phone play a
// whole group; the texts are fixed strings, never anything a person typed.
import {
  addMembers,
  closeDevice,
  createDevice,
  createGroup,
  createKeyPackages,
  encrypt,
  exportState,
  groupMembers,
  joinFromWelcome,
  MlsError,
  openDevice,
  processMessage,
  removeMembers,
  type DeviceHandle,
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
  stateBytes: number;
  /** 1 when the state went through the keychain and back, 0 when this build has no keychain. */
  secureStorage: number;
  saveStateMs: number;
  loadStateMs: number;
};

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

async function failsToOpen(device: DeviceHandle, group: Uint8Array, message: Uint8Array): Promise<boolean> {
  try {
    await processMessage(device, group, message);
    return false;
  } catch (error) {
    return error instanceof MlsError && error.code === "invalid_message";
  }
}

type Create = (identity: string) => Promise<DeviceHandle>;

/**
 * Runs a scenario with a `create` that remembers each device it makes, and
 * closes them all when the scenario ends, passed or failed. Closing a device
 * a scenario already closed does nothing.
 */
async function withDevices(work: (create: Create) => Promise<void>): Promise<void> {
  const made: DeviceHandle[] = [];
  try {
    await work(async (identity) => {
      const device = await createDevice(bytes(identity));
      made.push(device);
      return device;
    });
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
    const { welcome } = await addMembers(devices[0], group, keyPackages);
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

async function fiftyMembers(measurements: Partial<Measurements>, noKeychain: boolean): Promise<void> {
  const group = bytes("check-fifty");
  await withDevices(async (create) => {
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
      const processed = await timed(() => processMessage(devices[1], group, added[0].commit));
      expect(processed[0].kind === "commit", "a member did not apply the add");
      commit.push(processed[1]);
      for (const device of devices.slice(2)) await processMessage(device, group, added[0].commit);
      await joinFromWelcome(newcomer, added[0].welcome);
      expect((await groupMembers(newcomer, group)).length === 51, "the new member does not see 51 members");

      const removed = await timed(() => removeMembers(devices[0], group, [bytes(identity)]));
      remove.push(removed[1]);
      measurements.removeCommitBytes = removed[0].commit.length;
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

    // The state the app would keep for one member of this group.
    const state = await exportState(devices[1]);
    measurements.stateBytes = state.length;
    const restored = await openDevice(state);
    try {
      const after = await encrypt(devices[0], group, bytes("after the restore"));
      expect(text((await processMessage(restored, group, after)).plaintext) === "after the restore", "the restored device did not open a message");
    } finally {
      await closeDevice(restored);
    }
    await keepInSecureStorage(state, measurements, noKeychain);
  });
}

/**
 * Through the keychain and back. iOS gives an unsigned app no keychain, so in
 * the unsigned simulator build alone a failed first write is reported as
 * secure storage unavailable; in any other build it fails the scenario.
 */
async function keepInSecureStorage(
  state: Uint8Array,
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
  const [, saveStateMs] = await timed(() => saveState("check", state));
  const [loaded, loadStateMs] = await timed(() => loadState("check"));
  await deleteState("check");
  Object.assign(measurements, { secureStorage: 1, saveStateMs, loadStateMs });
  expect(loaded !== null && loaded.length === state.length && loaded.every((byte, at) => byte === state[at]), "the saved state did not come back");
  expect((await loadState("check")) === null, "the deleted state is still saved");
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
      const { commit, welcome } = await addMembers(a, group, [await keyPackage(newcomer)]);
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
    const first = await addMembers(anaPhone, group, [await keyPackage(benPhone)]);
    await joinFromWelcome(benPhone, first.welcome);

    const tabletKeyPackage = await keyPackage(anaTablet);
    const [, joinMs] = await timed(async () => {
      const { commit, welcome } = await addMembers(benPhone, group, [tabletKeyPackage]);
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

/**
 * Runs every scenario. A failure is reported by its fixed description, never
 * with message bytes. `noKeychain` is true only in a build known to have no
 * keychain, where the secure storage step may report itself unavailable.
 */
export async function runScenarios({ noKeychain }: { noKeychain: boolean }): Promise<Report> {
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
  await run("A 50-member group adds, removes and sends", () => fiftyMembers(measurements, noKeychain));
  await run("An offline device catches up in order", () => offlineCatchUp(measurements));
  await run("A second device of one person joins as a member", () => secondDevice(measurements));
  return { passed: scenarios.every((scenario) => scenario.passed), scenarios, measurements };
}
