import { logWarn } from "@/log";

import { openKey, PASSKEY_SALT, sealKey, SIGN_IN_SECRET_MS } from "./passkey";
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
    expect(f.native.createPasskey).toHaveBeenCalledWith("app.two42.io", "Y2hhbGxlbmdl", "dXNlcg", "ann@example.test", PASSKEY_SALT, [], true);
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
    await expect(f.passkeys().use([f.registered[0]])).resolves.toEqual(first);
    expect(f.auth.startRegistration).not.toHaveBeenCalled();
  });

  it("is refused from any other", async () => {
    const f = fakePasskeys();
    f.native.usePasskey.mockResolvedValueOnce({ result: "ok", id: "other", secret: "A".repeat(43) });
    await expect(f.passkeys().use(["theirs"])).resolves.toEqual(NEEDS_KEY);
  });

  it.each([
    ["TooOld", "needs_key"],
    ["AuthorizationError.1004", "try_again"],
    ["NoWindow", "try_again"],
  ])("%s: %s", async (code, why) => {
    const f = fakePasskeys();
    f.behaves.next.push({ result: "failed", code });
    await expect(f.passkeys().use(["theirs"])).resolves.toEqual({ ok: false, why });
    expect(codes()).toEqual([["use_passkey", code]]);
  });

  it("is refused at any other length", async () => {
    const f = fakePasskeys();
    f.native.usePasskey.mockResolvedValueOnce({ result: "ok", id: "theirs", secret: "c2hvcnQ" });
    await expect(f.passkeys().use(["theirs"])).resolves.toEqual(NEEDS_KEY);
  });
});

describe("signing in", () => {
  async function withPasskey() {
    const f = fakePasskeys();
    await f.passkeys().add();
    f.sent.length = 0;
    jest.clearAllMocks();
    return f;
  }

  it("asks for any passkey the person has, in one request that also gives the secret", async () => {
    const f = await withPasskey();
    const passkeys = f.passkeys();
    await expect(passkeys.signIn()).resolves.toEqual({ ok: true });
    expect(f.native.signIn.mock.calls).toEqual([["app.two42.io", "Y2hhbGxlbmdl", PASSKEY_SALT]]);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    const kept = passkeys.takeSignIn();
    expect(kept).toMatchObject({ ok: true, id: f.registered[0] });
    expect(kept?.secret).toHaveLength(32);
    // Given once.
    expect(passkeys.takeSignIn()).toBeNull();
  });

  it("sends the server and the log nothing of the secret, when adding one too", async () => {
    const f = fakePasskeys();
    const passkeys = f.passkeys();
    await passkeys.add();
    await passkeys.signIn();
    f.registered.length = 0;
    await passkeys.signIn();
    f.behaves.lookup = false;
    await passkeys.signIn();
    expect(f.sent).toHaveLength(4);
    expect(f.secrets).toHaveLength(4);
    const everything = JSON.stringify([f.sent, jest.mocked(logWarn).mock.calls]);
    for (const secret of f.secrets) for (const form of ["base64", "base64url", "hex"] as const) expect(everything).not.toContain(secret.toString(form));
    for (const { credential } of f.sent as { credential: { clientExtensionResults: object } }[]) expect(credential.clientExtensionResults).toEqual({});
  });

  it("holds the secret before the server answers, since the member area can open first", async () => {
    const f = await withPasskey();
    const passkeys = f.passkeys();
    let during: unknown = null;
    f.auth.verifyAuthentication.mockImplementationOnce(async () => {
      during = passkeys.takeSignIn();
      return { data: { session: {}, user: {} }, error: null };
    });
    await passkeys.signIn();
    expect(during).toMatchObject({ ok: true });
  });

  it("drops the secret after a few minutes, by the clock and by a timer", async () => {
    const f = await withPasskey();
    let now = 0;
    const timers: { run: () => void; ms: number }[] = [];
    const passkeys = f.passkeys({ now: () => now, later: (run, ms) => (timers.push({ run, ms }), () => undefined) });
    await passkeys.signIn();
    now = SIGN_IN_SECRET_MS;
    expect(passkeys.takeSignIn()).toBeNull();
    now = 0;
    await passkeys.signIn();
    expect(timers.map((t) => t.ms)).toEqual([SIGN_IN_SECRET_MS, SIGN_IN_SECRET_MS]);
    timers[1].run();
    expect(passkeys.takeSignIn()).toBeNull();
  });

  it("works with no secret, and then keeps none", async () => {
    const f = await withPasskey();
    f.behaves.secret = "never";
    const passkeys = f.passkeys();
    await expect(passkeys.signIn()).resolves.toEqual({ ok: true });
    expect(passkeys.takeSignIn()).toBeNull();
  });

  it("a cancel says nothing and logs nothing", async () => {
    const f = await withPasskey();
    f.behaves.next.push({ result: "declined" });
    await expect(f.passkeys().signIn()).resolves.toEqual({ ok: false, why: "cancelled" });
    expect(f.sent).toEqual([]);
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("tells a deleted passkey from any other failure, and keeps no secret for either", async () => {
    const f = await withPasskey();
    const passkeys = f.passkeys();
    f.registered.length = 0;
    await expect(passkeys.signIn()).resolves.toEqual({ ok: false, why: "deleted" });
    // Not known for sure: it may still be a good passkey.
    f.behaves.lookup = false;
    await expect(passkeys.signIn()).resolves.toEqual({ ok: false, why: "failed" });
    f.behaves.save = { name: "AuthApiError", status: 400, code: "webauthn_challenge_expired" };
    await expect(passkeys.signIn()).resolves.toEqual({ ok: false, why: "failed" });
    expect(passkeys.takeSignIn()).toBeNull();
  });

  it.each([
    ["the server is down", { server: { name: "AuthRetryableFetchError", status: 0 } }],
    ["the server is for another host", { rpId: "church.example" }],
  ])("fails, and asks the phone for nothing, when %s", async (_when, behaves) => {
    const f = await withPasskey();
    Object.assign(f.behaves, behaves);
    await expect(f.passkeys().signIn()).resolves.toEqual({ ok: false, why: "failed" });
    expect(f.native.signIn).not.toHaveBeenCalled();
  });

  it("is offered only where the phone can, for an https host", () => {
    const f = fakePasskeys();
    expect(f.passkeys().available()).toBe(true);
    expect(f.passkeys({ native: null }).available()).toBe(false);
    expect(f.passkeys({ host: null }).available()).toBe(false);
    f.native.available.mockReturnValue(false);
    expect(f.passkeys().available()).toBe(false);
  });
});

describe("adding a passkey", () => {
  it("makes one more beside those on the account, on a phone that gives no secret too", async () => {
    const f = fakePasskeys();
    await expect(f.passkeys().add()).resolves.toMatchObject({ ok: true, onUse: false });
    // The person's other phone, whose password app has none of them.
    f.kept.clear();
    f.behaves.secret = "on_use";
    const second = await f.passkeys().add();
    expect(second).toEqual({ ok: true, id: f.registered[1], secret: null, onUse: true });
    expect(f.native.createPasskey.mock.calls[1].slice(5)).toEqual([[f.registered[0]], false]);
    f.kept.clear();
    f.behaves.secret = "never";
    await expect(f.passkeys().add()).resolves.toMatchObject({ ok: true, secret: null, onUse: false });
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("says why not", async () => {
    const f = fakePasskeys();
    const passkeys = f.passkeys();
    await passkeys.add();
    await expect(passkeys.add()).resolves.toEqual({ ok: false, why: "excluded" });
    f.behaves.next.push({ result: "declined" }, { result: "failed", code: "TooOld" }, { result: "failed", code: "NoWindow" });
    await expect(passkeys.add()).resolves.toEqual({ ok: false, why: "cancelled" });
    await expect(passkeys.add()).resolves.toEqual({ ok: false, why: "too_old" });
    await expect(passkeys.add()).resolves.toEqual({ ok: false, why: "failed" });
    f.behaves.server = { name: "AuthApiError", status: 422, code: "too_many_passkeys" };
    await expect(passkeys.add()).resolves.toEqual({ ok: false, why: "full" });
  });
});

describe("a new passkey the server never answered for", () => {
  const LOST = { name: "AuthRetryableFetchError", status: 0 };

  it.each(["an error", "a throw"])("is added all the same, with its secret, when the server knows it (%s)", async (how) => {
    const f = fakePasskeys();
    f.auth.verifyRegistration.mockImplementationOnce(async ({ credential }) => {
      f.registered.push(credential.id);
      if (how === "a throw") throw new TypeError("Network request failed");
      return { data: null, error: LOST };
    });
    const added = await f.passkeys().add();
    expect(added).toMatchObject({ ok: true, id: f.registered[0], secret: expect.any(Uint8Array) });
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("isn't added when the server doesn't know it, can't say, or refused it", async () => {
    const f = fakePasskeys();
    f.behaves.save = LOST;
    await expect(f.passkeys().add()).resolves.toEqual({ ok: false, why: "failed" });
    f.kept.clear();
    f.behaves.lookup = false;
    await expect(f.passkeys().add()).resolves.toEqual({ ok: false, why: "failed" });
    f.kept.clear();
    const registered = jest.fn(async () => true);
    f.behaves.save = { name: "AuthApiError", status: 422, code: "too_many_passkeys" };
    await expect(f.passkeys({ registered }).add()).resolves.toEqual({ ok: false, why: "full" });
    expect(registered).not.toHaveBeenCalled();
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
