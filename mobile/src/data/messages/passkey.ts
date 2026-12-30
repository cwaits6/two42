import type { AuthPasskeyApi } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import type { NativeCredentials, PasskeyMade, PasskeyStopped } from "../../../modules/two42-credentials";

import { readKey } from "./backup";
import { mlsCode, type Mls } from "./device";
import { MESSAGES_ROUTE } from "./server";

/**
 * "two42 messages backup v1", padded with zeros to 32 bytes. Fixed and public: a passkey gives
 * its own secret for it, and signing in must ask for the same one before it knows who is there.
 * Changing it leaves every backup sealed for a passkey unopenable by it. Code on the web app's own
 * pages could ask the same passkey for the same secret, so the web app must never use this salt.
 */
export const PASSKEY_SALT = "dHdvNDIgbWVzc2FnZXMgYmFja3VwIHYxAAAAAAAAAAA";
const SECRET_BYTES = 32;

/** A passkey and the secret it gave. The secret stays in memory, only until the key is sealed or opened with it. */
export type PasskeySecret = { ok: true; id: string; secret: Uint8Array };

/**
 * `needs_key` when no passkey can do this here, so the key has to; `try_again` when the phone or the
 * password app failed in a way that may pass; `offline` when the server gave no answer.
 */
export type NoSecret = { ok: false; why: "declined" | "needs_key" | "try_again" | "offline" };

export type Passkeys = {
  /** The secret of the person's one passkey, made now if they have none. */
  forBackup(): Promise<PasskeySecret | NoSecret>;
  /** The secret of the passkey with this id. Asks the server for nothing, so it works while passkeys are off there. */
  use(id: string): Promise<PasskeySecret | NoSecret>;
};

export type PasskeyDeps = {
  /** Null in a build without the module. */
  native: NativeCredentials | null;
  /** The web app's host, or null when it isn't an https address. */
  host: string | null;
  auth: () => Pick<AuthPasskeyApi, "startRegistration" | "verifyRegistration">;
  random: (bytes: number) => Uint8Array;
};

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function secretBytes(secret: string | undefined): Uint8Array | null {
  if (!secret) return null;
  try {
    const base64 = secret.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    return bytes.length === SECRET_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

/** What the server gets of a new passkey. Built field by field, so the secret can't go with it. */
function registration(made: PasskeyMade) {
  return {
    id: made.id,
    rawId: made.id,
    type: "public-key" as const,
    authenticatorAttachment: "platform" as const,
    clientExtensionResults: {},
    response: {
      clientDataJSON: made.clientDataJSON,
      attestationObject: made.attestationObject,
      transports: ["internal" as const, "hybrid" as const],
    },
  };
}

const no = (why: NoSecret["why"]): NoSecret => ({ ok: false, why });

/** Only a fixed word or the error's own code is written, so nothing a passkey gave can be. */
function needsKey(step: string, code: unknown): NoSecret {
  logWarn("Passkey not used for the backup", { code }, { route: MESSAGES_ROUTE, step });
  return no("needs_key");
}

/** The module's own answers that come out the same however often it is asked. */
const LASTING = new Set(["TooOld", "BadInput", "NoAttestation", "OtherCredential"]);

function mayPass(step: string, code: unknown): NoSecret {
  needsKey(step, code);
  return no("try_again");
}

type AuthFailure = { name?: string; status?: number; code?: string };

/** Status 0 is a request that got no answer; every other failure is the server saying no. */
function refused(error: AuthFailure, step: string): NoSecret {
  if (error.name === "AuthRetryableFetchError" && !error.status) return no("offline");
  return needsKey(step, error.code ?? String(error.status ?? "unknown"));
}

export function createPasskeys({ native, host, auth, random }: PasskeyDeps): Passkeys {
  // The person cancelled when asked for the passkey they already have. It may be gone from their
  // password app, so the next try offers to make one.
  let offerNew = false;
  // Set by a real cancel only: a sheet already showing is answered like one, and says nothing about the passkey.
  let cancelled = false;

  function stopped(result: PasskeyStopped, step: string): NoSecret {
    if (result.result !== "failed") return no("declined");
    return LASTING.has(result.code) ? needsKey(step, result.code) : mayPass(step, result.code);
  }

  async function secretOfOne(ids: string[]): Promise<PasskeySecret | NoSecret> {
    if (!native) return needsKey("use_passkey", "no_module");
    if (!host) return needsKey("use_passkey", "no_host");
    try {
      // Nothing is proved to the server here, so the phone makes the challenge and nobody checks the answer.
      const used = await native.usePasskey(host, toBase64Url(random(32)), PASSKEY_SALT, ids);
      cancelled = used.result === "declined";
      if (used.result !== "ok") return stopped(used, "use_passkey");
      if (!ids.includes(used.id)) return needsKey("use_passkey", "other_passkey");
      const secret = secretBytes(used.secret);
      return secret ? { ok: true, id: used.id, secret } : needsKey("use_passkey", "no_secret");
    } catch {
      return mayPass("use_passkey", "threw");
    }
  }

  async function secretOfTheirs(ids: string[]): Promise<PasskeySecret | NoSecret> {
    cancelled = false;
    const used = await secretOfOne(ids);
    offerNew = cancelled;
    return used;
  }

  return {
    async forBackup() {
      if (!native) return needsKey("make_passkey", "no_module");
      if (!host) return needsKey("make_passkey", "no_host");
      try {
        const started = await auth().startRegistration();
        if (started.error) return refused(started.error, "start_passkey");
        const { challenge_id: challengeId, options } = started.data;
        // A passkey made for another host would never open the backup from this app.
        if (options.rp.id !== host) return needsKey("start_passkey", "other_host");
        const theirs = (options.excludeCredentials ?? []).map((c) => c.id);
        if (theirs.length > 0 && !offerNew) return await secretOfTheirs(theirs);
        const made = await native.createPasskey(host, options.challenge, options.user.id, options.user.name, PASSKEY_SALT, theirs);
        if (made.result === "excluded") return await secretOfTheirs(theirs);
        if (made.result !== "ok") return stopped(made, "make_passkey");
        const saved = await auth().verifyRegistration({ challengeId, credential: registration(made) });
        if (saved.error) return refused(saved.error, "save_passkey");
        offerNew = false;
        const secret = secretBytes(made.secret);
        if (secret) return { ok: true, id: made.id, secret };
        if (!made.secretSupported) return needsKey("make_passkey", "no_secret");
        // Some password apps give the secret only when the passkey is used.
        return await secretOfOne([made.id]);
      } catch {
        // The error isn't read: it could carry what was passed.
        return mayPass("make_passkey", "threw");
      }
    },
    use: (id) => secretOfOne([id]),
  };
}

type Held = { profileId: string; keyId: string; key: string };

/** The Messages key, sealed with the passkey's secret, with whose it is and which backup it opens. */
export async function sealKey(m: Pick<Mls, "backupSeal">, secret: Uint8Array, held: Held): Promise<Uint8Array> {
  const { profileId, keyId, key } = held;
  return m.backupSeal(secret, new TextEncoder().encode(JSON.stringify({ v: 1, profileId, keyId, key })));
}

/** The key in `sealed`, or null when the secret doesn't open it or it is another person's or another backup's. */
export async function openKey(
  m: Pick<Mls, "backupOpen">,
  secret: Uint8Array,
  sealed: Uint8Array,
  { profileId, keyId }: Omit<Held, "key">,
): Promise<string | null> {
  const stopped = (code: string) => {
    logWarn("Sealed Messages key would not open", { code }, { route: MESSAGES_ROUTE, step: "open_sealed_key" });
    return null;
  };
  let plaintext: Uint8Array;
  try {
    plaintext = await m.backupOpen(secret, sealed);
  } catch (error) {
    return stopped(mlsCode(error));
  }
  try {
    const held = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<Held> & { v?: unknown };
    if (held.v !== 1 || held.profileId !== profileId || held.keyId !== keyId) return stopped("not_this_backup");
    const key = typeof held.key === "string" ? readKey(held.key) : null;
    return key ?? stopped("no_key");
  } catch {
    return stopped("unreadable");
  }
}
