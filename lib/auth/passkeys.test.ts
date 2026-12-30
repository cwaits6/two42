// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/log", () => ({ logWarn: (...args: unknown[]) => logged.push(args) }));

import {
  addPasskey,
  canUsePasskeys,
  claimPasskeyOffer,
  deletePasskeys,
  PASSKEY_COPY as COPY,
  passkeysOn,
  readPasskeyState,
  readPasskeyStateSoon,
  signInWithPasskey,
  type PasskeyClient,
} from "./passkeys";
import {
  fakePasskeyClient,
  madePasskey,
  onePasskey,
  removePasskeyBrowser,
  stubAuthSettings,
  stubPasskeyBrowser,
  usedPasskey,
} from "./passkeys.testing";
import { safeNext } from "./safeNext";

const named = (name: string) => Object.assign(new Error("no"), { name });

let fake: ReturnType<typeof fakePasskeyClient>;
let client: PasskeyClient;
let credentials: ReturnType<typeof stubPasskeyBrowser>;

beforeEach(() => {
  logged.length = 0;
  fake = fakePasskeyClient();
  client = { auth: { passkey: fake.passkey }, rpc: fake.rpc } as unknown as PasskeyClient;
  credentials = stubPasskeyBrowser();
});
afterEach(() => vi.unstubAllGlobals());

describe("whether passkeys can be used", () => {
  it("is on only when the server clearly says so", async () => {
    stubAuthSettings(true);
    expect(await passkeysOn()).toBe(true);
    for (const answer of [false, undefined, "true", null]) {
      stubAuthSettings(answer);
      expect(await passkeysOn()).toBe(false);
    }
  });

  it("isn't known when the server can't be reached, refuses, or takes too long", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));
    expect(await passkeysOn()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    expect(await passkeysOn()).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, { signal }: RequestInit) => new Promise((_, no) => signal!.addEventListener("abort", () => no(signal!.reason)))),
    );
    expect(await passkeysOn(5)).toBeNull();
  });

  it("needs a browser with its own passkeys or a way to a phone's", async () => {
    expect(await canUsePasskeys()).toBe(true);
    stubPasskeyBrowser({ own: false, phone: true });
    expect(await canUsePasskeys()).toBe(true);
    stubPasskeyBrowser({ own: false });
    expect(await canUsePasskeys()).toBe(false);
    removePasskeyBrowser();
    expect(await canUsePasskeys()).toBe(false);
  });
});

describe("signing in", () => {
  it("names no passkey, asks for no extension, and sends none back", async () => {
    credentials.get.mockResolvedValue(usedPasskey());
    expect(await signInWithPasskey(client)).toEqual({ ok: true });
    const asked = credentials.get.mock.calls[0][0].publicKey;
    expect(Object.keys(asked).sort()).toEqual(["challenge", "rpId", "timeout", "userVerification"]);
    const sent = fake.passkey.verifyAuthentication.mock.calls[0][0];
    expect(sent).toMatchObject({ challengeId: "c1", credential: { id: "cred-1", clientExtensionResults: {} } });
    expect(JSON.stringify(sent)).not.toContain("never-sent");
  });

  it.each(["NotAllowedError", "AbortError"])("answers cancelled for %s, and logs nothing", async (name) => {
    credentials.get.mockRejectedValue(named(name));
    expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "cancelled" });
    expect(logged).toEqual([]);
  });

  it.each(["webauthn_verification_failed", "webauthn_credential_not_found"])(
    "tells a deleted passkey from another failure after %s",
    async (code) => {
      credentials.get.mockResolvedValue(usedPasskey());
      fake.passkey.verifyAuthentication.mockResolvedValue({ data: null, error: { code } });
      fake.answers.registered = false;
      expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "deleted" });
      expect(fake.rpc).toHaveBeenCalledWith("passkey_registered", { _credential_id: "cred-1" });
      fake.answers.registered = true;
      expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "failed" });
      fake.failing.add("passkey_registered");
      expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "failed" });
    },
  );

  it("fails for anything else, without asking which passkey it was", async () => {
    fake.passkey.startAuthentication.mockResolvedValueOnce({ data: null, error: { code: "over_request_rate_limit" } } as never);
    expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "failed" });
    credentials.get.mockRejectedValue(named("SecurityError"));
    expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "failed" });
    credentials.get.mockResolvedValue(usedPasskey());
    fake.passkey.verifyAuthentication.mockResolvedValue({ data: null, error: { code: "webauthn_challenge_expired" } });
    expect(await signInWithPasskey(client)).toEqual({ ok: false, why: "failed" });
    expect(fake.rpc).not.toHaveBeenCalled();
  });
});

describe("adding a passkey", () => {
  it("asks for no extension, leaves out the ones they have, and sends no extension back", async () => {
    credentials.create.mockResolvedValue(madePasskey());
    expect(await addPasskey(client)).toEqual({ ok: true });
    const asked = credentials.create.mock.calls[0][0].publicKey;
    expect(asked).not.toHaveProperty("extensions");
    expect(new TextDecoder().decode(asked.excludeCredentials[0].id)).toBe("old");
    const sent = fake.passkey.verifyRegistration.mock.calls[0][0];
    expect(sent).toMatchObject({ challengeId: "c2", credential: { id: "cred-2", clientExtensionResults: {} } });
    expect(JSON.stringify(sent)).not.toContain("never-sent");
  });

  it("says why it couldn't", async () => {
    credentials.create.mockRejectedValueOnce(named("NotAllowedError"));
    expect(await addPasskey(client)).toEqual({ ok: false, why: "cancelled" });
    credentials.create.mockRejectedValueOnce(named("InvalidStateError"));
    expect(await addPasskey(client)).toMatchObject({ message: COPY.excluded });
    fake.passkey.startRegistration.mockResolvedValueOnce({ data: null, error: { code: "too_many_passkeys" } } as never);
    expect(await addPasskey(client)).toMatchObject({ message: COPY.full });
    credentials.create.mockResolvedValue(madePasskey());
    fake.passkey.verifyRegistration.mockResolvedValueOnce({ data: null, error: { code: "webauthn_verification_failed" } });
    expect(await addPasskey(client)).toMatchObject({ message: COPY.notAdded });
  });
});

describe("a new passkey the server never answered for", () => {
  beforeEach(() => credentials.create.mockResolvedValue(madePasskey()));

  it("is added all the same when the server knows it", async () => {
    fake.passkey.verifyRegistration.mockResolvedValueOnce({ data: null, error: { name: "AuthRetryableFetchError", status: 0 } });
    expect(await addPasskey(client)).toEqual({ ok: true });
    expect(fake.rpc).toHaveBeenCalledWith("passkey_registered", { _credential_id: "cred-2" });
    fake.passkey.verifyRegistration.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await addPasskey(client)).toEqual({ ok: true });
  });

  it("isn't added when the server doesn't know it or can't say", async () => {
    fake.passkey.verifyRegistration.mockResolvedValue({ data: null, error: { name: "AuthRetryableFetchError", status: 0 } });
    fake.answers.registered = false;
    expect(await addPasskey(client)).toMatchObject({ message: COPY.notAdded });
    fake.failing.add("passkey_registered");
    expect(await addPasskey(client)).toMatchObject({ message: COPY.notAdded });
  });
});

describe("the person's passkeys", () => {
  it("reads each with whether it opens the backup", async () => {
    fake.state.passkeys = [onePasskey({ opens_backup: true })];
    fake.state.deleted_opens_backup = true;
    expect(await readPasskeyState(client)).toEqual({
      passkeys: [{ id: "p1", name: "Apple Passwords", createdAt: "2026-12-01T12:00:00Z", lastUsedAt: null, opensBackup: true }],
      deletedOpensBackup: true,
      offerDue: false,
    });
    fake.failing.add("own_passkey_state");
    expect(await readPasskeyState(client)).toBeNull();
  });

  it("holds nobody up when the read never answers", async () => {
    fake.rpc.mockReturnValue(new Promise(() => {}));
    expect(await readPasskeyStateSoon(client, 5)).toBeNull();
    expect(await claimPasskeyOffer(client, 5)).toBe(false);
  });

  it("claims the offer as a place where backup is not on, and shows none when that fails", async () => {
    expect(await claimPasskeyOffer(client)).toBe(true);
    expect(fake.rpc).toHaveBeenCalledWith("passkey_offer_claim", { _backup_on_here: false });
    fake.answers.claim = false;
    expect(await claimPasskeyOffer(client)).toBe(false);
    fake.failing.add("passkey_offer_claim");
    expect(await claimPasskeyOffer(client)).toBe(false);
  });

  it("counts one already gone as deleted, and says when one is left", async () => {
    fake.passkey.delete.mockResolvedValueOnce({ data: null, error: { status: 404 } });
    expect(await deletePasskeys(client, ["p1", "p2"])).toBe(true);
    fake.passkey.delete.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    expect(await deletePasskeys(client, ["p1", "p2"])).toBe(false);
    expect(fake.passkey.delete).toHaveBeenCalledTimes(4);
  });
});

describe("safeNext", () => {
  it.each([
    ["/g/1/calendar?date=2#top", "/g/1/calendar?date=2#top"],
    [null, "/dashboard"],
    ["", "/dashboard"],
    ["https://evil.example/x", "/dashboard"],
    ["//evil.example/x", "/dashboard"],
    ["/\\evil.example", "/dashboard"],
    ["javascript:alert(1)", "/dashboard"],
  ])("opens %j as %s", (raw, expected) => {
    expect(safeNext(raw)).toBe(expected);
  });
});
