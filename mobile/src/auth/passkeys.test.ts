import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fakePasskeys } from "@/data/messages/testPasskeys";
import type { Viewer } from "@/data/types";
import { logWarn } from "@/log";
import { PASSKEY_COPY } from "@/screens/passkeys/passkeyCopy";

import { createPasskeyBackend, PASSKEYS_WAIT_MS, passkeysOn, type PasskeyDb } from "./passkeys";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref"), logWarn: jest.fn(), logInfo: jest.fn() }));

const SETTINGS = { url: "https://db.example", key: "public" };
const viewer = { userId: "u1" } as Viewer;
const answers = (body: unknown, ok = true) => jest.fn(async () => ({ ok, json: async () => body }) as Response);

function world({ here = false, opens = true }: { here?: boolean; opens?: boolean } = {}) {
  const f = fakePasskeys();
  const db = {
    auth: { passkey: { delete: jest.fn(async (_: { passkeyId: string }): Promise<{ error: { code?: string; status?: number } | null }> => ({ error: null })) } },
    rpc: jest.fn(async (_fn: string, _args?: Record<string, unknown>): Promise<{ data: unknown; error: { code?: string } | null }> => ({ data: true, error: null })),
  };
  const messages = { backupOnHere: jest.fn(async (): Promise<boolean | "locked"> => here), openBackupWith: jest.fn(async () => opens) };
  return { f, db, messages, backend: createPasskeyBackend(db as PasskeyDb, f.passkeys(), messages, SETTINGS) };
}

beforeEach(() => jest.clearAllMocks());

it("says what the web app says", () => {
  const web = readFileSync(join(__dirname, "../../../lib/auth/passkeys.ts"), "utf8");
  for (const words of Object.values(PASSKEY_COPY)) expect(web).toContain(JSON.stringify(words));
});

describe("whether passkeys are on", () => {
  it("is asked of the server's public settings", async () => {
    const request = answers({ passkeys_enabled: true });
    await expect(passkeysOn(SETTINGS, request)).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith("https://db.example/auth/v1/settings", expect.objectContaining({ headers: { apikey: "public" } }));
  });

  it.each([
    ["off", answers({ passkeys_enabled: false }), false],
    ["missing", answers({}), false],
    ["refused", answers({ passkeys_enabled: true }, false), null],
    ["unreachable", jest.fn(async () => Promise.reject(new TypeError("Network request failed"))), null],
  ])("when the answer is %s, with no log line", async (_what, request, on) => {
    await expect(passkeysOn(SETTINGS, request as unknown as typeof fetch)).resolves.toBe(on);
    expect(logWarn).not.toHaveBeenCalled();
  });

  it("isn't known when the answer takes too long", async () => {
    jest.useFakeTimers();
    try {
      const asked = passkeysOn(SETTINGS, () => new Promise(() => undefined));
      await jest.advanceTimersByTimeAsync(PASSKEYS_WAIT_MS);
      await expect(asked).resolves.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("the passkeys on the account", () => {
  it("are read by the server's own function", async () => {
    const { db, backend } = world();
    db.rpc.mockResolvedValueOnce({
      data: { passkeys: [{ id: "p1", name: null, created_at: "2027-01-01T00:00:00Z", last_used_at: null, opens_backup: true }], deleted_opens_backup: false, offer_due: true },
      error: null,
    });
    await expect(backend.state()).resolves.toEqual({
      passkeys: [{ id: "p1", name: null, createdAt: "2027-01-01T00:00:00Z", lastUsedAt: null, opensBackup: true }],
      deletedOpensBackup: false,
      offerDue: true,
    });
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(backend.state()).rejects.toMatchObject({ reference: "ref" });
  });

  it("are deleted one by one, and one already gone counts", async () => {
    const { db, backend } = world();
    db.auth.passkey.delete.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { status: 404 } });
    await expect(backend.delete(["p1", "p2"])).resolves.toBe(true);
    db.auth.passkey.delete.mockResolvedValueOnce({ error: { status: 500 } }).mockResolvedValueOnce({ error: null });
    await expect(backend.delete(["p3", "p4"])).resolves.toBe(false);
    expect(db.auth.passkey.delete.mock.calls.map(([p]) => p.passkeyId)).toEqual(["p1", "p2", "p3", "p4"]);
  });
});

describe("the one offer", () => {
  it.each([true, false])("tells the server whether backup is on here: %s", async (here) => {
    const { db, backend } = world({ here });
    await expect(backend.claimOffer(viewer)).resolves.toBe(true);
    expect(db.rpc).toHaveBeenCalledWith("passkey_offer_claim", { _backup_on_here: here });
  });

  it("isn't used up while the person's messages are locked here", async () => {
    const { db, messages, backend } = world();
    messages.backupOnHere.mockResolvedValueOnce("locked");
    await expect(backend.claimOffer(viewer)).resolves.toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("isn't shown when it can't be claimed", async () => {
    const { db, messages, backend } = world();
    db.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(backend.claimOffer(viewer)).resolves.toBe(false);
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: "500" } });
    await expect(backend.claimOffer(viewer)).resolves.toBe(false);
    messages.backupOnHere.mockRejectedValueOnce(new Error("locked"));
    await expect(backend.claimOffer(viewer)).resolves.toBe(false);
    // An account with no profile in a church has no backup to ask about.
    await expect(backend.claimOffer(null)).resolves.toBe(true);
    expect(messages.backupOnHere).toHaveBeenCalledTimes(3);
  });
});

describe("an offer the server is slow to answer", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("holds nobody up", async () => {
    const { db, backend } = world();
    db.rpc.mockReturnValueOnce(new Promise(() => undefined));
    const claimed = backend.claimOffer(viewer);
    await jest.advanceTimersByTimeAsync(PASSKEYS_WAIT_MS);
    await expect(claimed).resolves.toBe(false);
  });

  it("isn't used up when the backup here takes too long to tell", async () => {
    const { db, messages, backend } = world();
    messages.backupOnHere.mockReturnValueOnce(new Promise(() => undefined));
    const claimed = backend.claimOffer(viewer);
    await jest.advanceTimersByTimeAsync(PASSKEYS_WAIT_MS);
    await expect(claimed).resolves.toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe("adding a passkey", () => {
  it("leaves the backup alone while there is none here", async () => {
    const { f, messages, backend } = world();
    await expect(backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: null });
    expect(messages.openBackupWith).not.toHaveBeenCalled();
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("lets it open the backup here, with the secret it gave", async () => {
    const { f, messages, backend } = world({ here: true });
    await expect(backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: true });
    expect(messages.openBackupWith).toHaveBeenCalledWith(viewer, { id: f.registered[0], secret: expect.any(Uint8Array) });
    expect(f.native.usePasskey).not.toHaveBeenCalled();
  });

  it("asks once more for a secret given only on use", async () => {
    const { f, backend } = world({ here: true });
    f.behaves.secret = "on_use";
    await expect(backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: true });
    expect(f.native.usePasskey).toHaveBeenCalledTimes(1);
    expect(f.native.usePasskey.mock.calls[0][3]).toEqual(f.registered);
  });

  it("says it doesn't open the backup, and asks for it no second time, while the person's messages are locked here", async () => {
    const { f, messages, backend } = world();
    f.behaves.secret = "on_use";
    messages.backupOnHere.mockResolvedValueOnce("locked");
    await expect(backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: false });
    expect(f.registered).toHaveLength(1);
    expect(f.native.usePasskey).not.toHaveBeenCalled();
    expect(messages.openBackupWith).not.toHaveBeenCalled();
  });

  it("tries the backup when it can't tell whether one is here", async () => {
    const { messages, backend } = world({ opens: false });
    messages.backupOnHere.mockRejectedValueOnce(new Error("unread"));
    await expect(backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: false });
  });

  it("still adds it when it gives no secret, the second request is cancelled, or the backup can't take it", async () => {
    const none = world({ here: true });
    none.f.behaves.secret = "never";
    await expect(none.backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: false });
    expect(none.messages.openBackupWith).not.toHaveBeenCalled();
    expect(none.f.registered).toHaveLength(1);

    const cancelled = world({ here: true });
    cancelled.f.behaves.secret = "on_use";
    cancelled.f.native.usePasskey.mockResolvedValueOnce({ result: "declined" });
    await expect(cancelled.backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: false });
    expect(cancelled.messages.openBackupWith).not.toHaveBeenCalled();

    const refused = world({ here: true, opens: false });
    await expect(refused.backend.add(viewer)).resolves.toEqual({ ok: true, opensBackup: false });
  });
});
