import { logWarn } from "@/log";

import { openKey, PASSKEY_SALT, sealKey } from "./passkey";
import { fakePasskeys } from "./testPasskeys";
import { fakeMls } from "./testWorld";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));

const NEEDS_KEY = { ok: false, why: "needs_key" };
const codes = () => jest.mocked(logWarn).mock.calls.map(([, error, context]) => [context?.step, (error as { code: string }).code]);

beforeEach(() => jest.clearAllMocks());

it("asks for the secret with the one fixed salt", () => {
  // Every backup a passkey opens is sealed under it: changing it leaves them all unopenable.
  const salt = Buffer.from(PASSKEY_SALT, "base64url");
  expect(salt).toHaveLength(32);
  expect(salt.toString("utf8")).toBe("two42 messages backup v1".padEnd(32, "\0"));
});

describe("the secret for a new backup", () => {
  it("comes from making the passkey, in one request to the phone", async () => {
    const f = fakePasskeys();
    const got = await f.passkeys().forBackup();
    expect(got).toMatchObject({ ok: true, id: f.registered[0] });
    expect(got.ok && got.secret).toHaveLength(32);
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
    expect(f.native.createPasskey).toHaveBeenCalledWith("app.two42.io", "Y2hhbGxlbmdl", "dXNlcg", "ann@example.test", PASSKEY_SALT, []);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("is asked for once more when the password app gives it only on use", async () => {
    const f = fakePasskeys();
    f.behaves.secret = "on_use";
    await expect(f.passkeys().forBackup()).resolves.toMatchObject({ ok: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey.mock.calls[0][3]).toEqual(f.registered);
  });

  it("comes from the passkey the person already has, and no second one is made", async () => {
    const f = fakePasskeys();
    const first = await f.passkeys().forBackup();
    await expect(f.passkeys().forBackup()).resolves.toEqual(first);
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
    expect(f.registered).toHaveLength(1);
  });

  it("offers a new passkey after a cancel, for one deleted from the password app", async () => {
    const f = fakePasskeys();
    const passkeys = f.passkeys();
    await passkeys.forBackup();
    f.kept.clear();
    await expect(passkeys.forBackup()).resolves.toEqual({ ok: false, why: "declined" });
    await expect(passkeys.forBackup()).resolves.toMatchObject({ ok: true });
    expect(f.registered).toHaveLength(2);
  });

  it("goes back to the passkey they have when the phone finds it after all", async () => {
    const f = fakePasskeys();
    const passkeys = f.passkeys();
    const first = await passkeys.forBackup();
    f.behaves.next.push({ result: "declined" });
    await expect(passkeys.forBackup()).resolves.toEqual({ ok: false, why: "declined" });
    await expect(passkeys.forBackup()).resolves.toEqual(first);
    expect(f.registered).toHaveLength(1);
  });

  it("doesn't offer a new passkey after a sheet that was already showing", async () => {
    const f = fakePasskeys();
    const passkeys = f.passkeys();
    const first = await passkeys.forBackup();
    f.behaves.next.push({ result: "busy" });
    await expect(passkeys.forBackup()).resolves.toEqual({ ok: false, why: "declined" });
    await expect(passkeys.forBackup()).resolves.toEqual(first);
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
  });

  it("registers a passkey that gives no secret, and leaves the backup to a key", async () => {
    const f = fakePasskeys();
    f.behaves.secret = "never";
    await expect(f.passkeys().forBackup()).resolves.toEqual(NEEDS_KEY);
    expect(f.registered).toHaveLength(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(codes()).toEqual([["make_passkey", "no_secret"]]);
  });

  it("a cancel changes nothing, and is not logged", async () => {
    const f = fakePasskeys();
    f.behaves.next.push({ result: "declined" });
    await expect(f.passkeys().forBackup()).resolves.toEqual({ ok: false, why: "declined" });
    expect(f.sent).toEqual([]);
    expect(logWarn).not.toHaveBeenCalled();
  });

  it.each([
    ["passkeys are off", { name: "AuthApiError", status: 404, code: "passkey_disabled" }, NEEDS_KEY, "passkey_disabled"],
    ["it is down", { name: "AuthRetryableFetchError", status: 503 }, NEEDS_KEY, "503"],
    ["there is no answer", { name: "AuthRetryableFetchError", status: 0 }, { ok: false, why: "offline" }, null],
  ])("when %s on the server, the phone asks for nothing", async (_when, error, outcome, code) => {
    const f = fakePasskeys();
    f.behaves.server = error;
    await expect(f.passkeys().forBackup()).resolves.toEqual(outcome);
    expect(f.native.createPasskey).not.toHaveBeenCalled();
    expect(codes()).toEqual(code ? [["start_passkey", code]] : []);
  });

  it.each([
    ["refuses to save the new passkey", { name: "AuthApiError", status: 422, code: "too_many_passkeys" }, NEEDS_KEY, "too_many_passkeys"],
    ["never answers whether it saved it", { name: "AuthRetryableFetchError", status: 0 }, { ok: false, why: "offline" }, null],
  ])("when the server %s, no secret is given", async (_when, error, outcome, code) => {
    const f = fakePasskeys();
    f.behaves.save = error;
    // Exactly this: a secret in it would let the backup turn on for a passkey the server doesn't know.
    await expect(f.passkeys().forBackup()).resolves.toEqual(outcome);
    expect(f.native.createPasskey).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(codes()).toEqual(code ? [["save_passkey", code]] : []);
  });

  it.each([
    ["no_module", { native: null }],
    ["no_host", { host: null }],
    ["other_host", { host: "church.example" }],
  ])("%s: a key has to do it", async (code, deps) => {
    const f = fakePasskeys();
    await expect(f.passkeys(deps).forBackup()).resolves.toEqual(NEEDS_KEY);
    expect(f.native.createPasskey).not.toHaveBeenCalled();
    expect(codes()).toEqual([[expect.any(String), code]]);
  });

  it("a phone that is too old is logged by its code", async () => {
    const f = fakePasskeys();
    f.behaves.next.push({ result: "failed", code: "TooOld" });
    await expect(f.passkeys().forBackup()).resolves.toEqual(NEEDS_KEY);
    expect(codes()).toEqual([["make_passkey", "TooOld"]]);
  });

  it("an error that quotes a secret is never read", async () => {
    const f = fakePasskeys();
    f.behaves.next.push(Object.assign(new Error("s3cret"), { code: "s3cret" }));
    await expect(f.passkeys().forBackup()).resolves.toEqual({ ok: false, why: "try_again" });
    expect(JSON.stringify(jest.mocked(logWarn).mock.calls)).not.toContain("s3cret");
  });
});

describe("the secret of a passkey the backup names", () => {
  it("is asked for without the server, and only from that passkey", async () => {
    const f = fakePasskeys();
    const first = await f.passkeys().forBackup();
    jest.clearAllMocks();
    f.behaves.server = { name: "AuthApiError", status: 404, code: "passkey_disabled" };
    await expect(f.passkeys().use(f.registered[0])).resolves.toEqual(first);
    expect(f.auth.startRegistration).not.toHaveBeenCalled();
  });

  it("is refused from any other", async () => {
    const f = fakePasskeys();
    f.native.usePasskey.mockResolvedValueOnce({ result: "ok", id: "other", secret: "A".repeat(43) });
    await expect(f.passkeys().use("theirs")).resolves.toEqual(NEEDS_KEY);
  });

  it.each([
    ["TooOld", "needs_key"],
    ["AuthorizationError.1004", "try_again"],
    ["NoWindow", "try_again"],
  ])("%s: %s", async (code, why) => {
    const f = fakePasskeys();
    f.behaves.next.push({ result: "failed", code });
    await expect(f.passkeys().use("theirs")).resolves.toEqual({ ok: false, why });
    expect(codes()).toEqual([["use_passkey", code]]);
  });

  it("is refused at any other length", async () => {
    const f = fakePasskeys();
    f.native.usePasskey.mockResolvedValueOnce({ result: "ok", id: "theirs", secret: "c2hvcnQ" });
    await expect(f.passkeys().use("theirs")).resolves.toEqual(NEEDS_KEY);
  });
});

describe("the sealed Messages key", () => {
  const { mls } = fakeMls(() => undefined);
  const secret = new Uint8Array(32).fill(7);
  const held = { profileId: "ann", keyId: "k1", key: "ABCDEFGHJKMNPQRSTVWXYZ23" };

  it("opens with the secret, for its own person and backup", async () => {
    await expect(openKey(mls, secret, await sealKey(mls, secret, held), held)).resolves.toBe(held.key);
  });

  it.each([
    ["another secret", new Uint8Array(32).fill(8), held],
    ["another person", secret, { ...held, profileId: "ben" }],
    ["another backup", secret, { ...held, keyId: "k2" }],
  ])("gives nothing for %s", async (_what, tried, whose) => {
    await expect(openKey(mls, tried, await sealKey(mls, secret, held), whose)).resolves.toBeNull();
  });
});
