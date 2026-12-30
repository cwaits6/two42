import type { AuthPasskeyApi } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import type { NativeCredentials, PasskeyMade, PasskeySignedIn, PasskeyStopped } from "../../../modules/two42-credentials";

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

/** `deleted` only when the server is sure it doesn't know the passkey. */
export type SignedIn = { ok: true } | { ok: false; why: "cancelled" | "deleted" | "failed" };

/**
 * `too_old` on an iPhone that can't be told of the passkeys already on the account, so it can't add
 * another beside them. In a passkey made to sign in with, `secret` is null when the password app didn't give it, and
 * `onUse` when it may still give it once the passkey is used.
 */
export type Added =
  | { ok: true; id: string; secret: Uint8Array | null; onUse: boolean }
  | { ok: false; why: "cancelled" | "excluded" | "full" | "too_old" | "failed" };

export type Passkeys = {
  /** Whether this phone can make and use a passkey for the web app's host. */
  available(): boolean;
  /** The secret of a passkey the person has on their account, or of one made now if they have none. */
  forBackup(): Promise<PasskeySecret | NoSecret>;
  /** The secret of whichever of these passkeys the person uses. Asks the server for nothing, so it works while passkeys are off there. */
  use(ids: string[]): Promise<PasskeySecret | NoSecret>;
  /** Signs in with any passkey the person has, and keeps the secret it gave for `takeSignIn`. */
  signIn(): Promise<SignedIn>;
  /** The passkey just signed in with and its secret, given once and only for a few minutes. */
  takeSignIn(): PasskeySecret | null;
  forgetSignIn(): void;
  /** Makes one more passkey for the signed-in person. */
  add(): Promise<Added>;
};

/** How long the secret from signing in is kept for a restore that hasn't started. */
export const SIGN_IN_SECRET_MS = 5 * 60 * 1000;

export type PasskeyDeps = {
  /** Null in a build without the module. */
  native: NativeCredentials | null;
  /** The web app's host, or null when it isn't an https address. */
  host: string | null;
  auth: () => Pick<AuthPasskeyApi, "startRegistration" | "verifyRegistration" | "startAuthentication" | "verifyAuthentication">;
  /** Whether a passkey with this id is on anyone's account; null when it couldn't be told. */
  registered: (id: string) => Promise<boolean | null>;
  random: (bytes: number) => Uint8Array;
  now?: () => number;
  later?: (run: () => void, ms: number) => () => void;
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

/** What the server gets of a passkey used to sign in, built the same way. */
function assertion(used: PasskeySignedIn) {
  return {
    id: used.id,
    rawId: used.id,
    type: "public-key" as const,
    clientExtensionResults: {},
    response: {
      clientDataJSON: used.clientDataJSON,
      authenticatorData: used.authenticatorData,
      signature: used.signature,
      ...(used.userHandle ? { userHandle: used.userHandle } : {}),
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
const LASTING = new Set(["TooOld", "BadInput", "NoAttestation", "OtherCredential", "BadAnswer"]);

function mayPass(step: string, code: unknown): NoSecret {
  needsKey(step, code);
  return no("try_again");
}

type AuthFailure = { name?: string; status?: number; code?: string };

/** Status 0 is a request that got no answer; every other failure is the server saying no. */
function refused(error: AuthFailure, step: string): NoSecret {
  if (error.name === "AuthRetryableFetchError" && !error.status) return no("offline");
  return needsKey(step, codeOf(error));
}

const codeOf = (error: AuthFailure) => error.code ?? String(error.status ?? "unknown");

/** Supabase answers a passkey it doesn't know with either, and other failures with the first. */
const NOT_VERIFIED = new Set(["webauthn_verification_failed", "webauthn_credential_not_found"]);

const NOT_ADDED: Partial<Record<string, "full" | "excluded" | "too_old">> = {
  TooOld: "too_old",
  too_many_passkeys: "full",
  webauthn_credential_exists: "excluded",
};

function afterTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

export function createPasskeys({ native, host, auth, registered, random, now = Date.now, later = afterTimeout }: PasskeyDeps): Passkeys {
  // The person cancelled when asked for the passkey they already have. It may be gone from their
  // password app, so the next try offers to make one.
  let offerNew = false;
  // Set by a real cancel only: a sheet already showing is answered like one, and says nothing about the passkey.
  let cancelled = false;
  // Only ever in memory. The person it is for isn't known here: opening their backup with it is what tells.
  let signedInWith: { held: PasskeySecret; until: number; stop: () => void } | null = null;

  function forgetSignIn() {
    signedInWith?.stop();
    signedInWith = null;
  }

  function keepSignIn(id: string, secret: Uint8Array | null) {
    forgetSignIn();
    if (!secret) return;
    signedInWith = { held: { ok: true, id, secret }, until: now() + SIGN_IN_SECRET_MS, stop: later(forgetSignIn, SIGN_IN_SECRET_MS) };
  }

  function notSignedIn(step: string, code: string): SignedIn {
    logWarn("Passkey sign-in failed", { code }, { route: "/sign-in", step });
    return { ok: false, why: "failed" };
  }

  function notAdded(step: string, code: string): Added {
    logWarn("Passkey not added", { code }, { route: "/profile/passkeys", step });
    return { ok: false, why: NOT_ADDED[code] ?? "failed" };
  }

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
    available() {
      try {
        return !!host && native?.available() === true;
      } catch {
        return false;
      }
    },
    async signIn() {
      forgetSignIn();
      if (!native || !host) return notSignedIn("use", native ? "no_host" : "no_module");
      try {
        const started = await auth().startAuthentication();
        if (started.error) return notSignedIn("start", codeOf(started.error));
        const { challenge_id: challengeId, options } = started.data;
        if (options.rpId !== host) return notSignedIn("start", "other_host");
        const used = await native.signIn(host, options.challenge, PASSKEY_SALT);
        if (used.result === "failed") return notSignedIn("use", used.code);
        if (used.result !== "ok") return { ok: false, why: "cancelled" };
        // Kept first: the member area can open before the server's answer comes back here.
        keepSignIn(used.id, secretBytes(used.secret));
        const verified = await auth().verifyAuthentication({ challengeId, credential: assertion(used) });
        if (!verified.error) return { ok: true };
        forgetSignIn();
        const code = codeOf(verified.error);
        if (NOT_VERIFIED.has(code) && (await registered(used.id)) === false) return { ok: false, why: "deleted" };
        return notSignedIn("verify", code);
      } catch {
        // The error isn't read: it could carry what was passed.
        forgetSignIn();
        return notSignedIn("verify", "threw");
      }
    },
    takeSignIn() {
      const kept = signedInWith && now() < signedInWith.until ? signedInWith.held : null;
      forgetSignIn();
      return kept;
    },
    forgetSignIn,
    async add() {
      if (!native || !host) return notAdded("make", native ? "no_host" : "no_module");
      try {
        const started = await auth().startRegistration();
        if (started.error) return notAdded("start", codeOf(started.error));
        const { challenge_id: challengeId, options } = started.data;
        if (options.rp.id !== host) return notAdded("start", "other_host");
        const theirs = (options.excludeCredentials ?? []).map((c) => c.id);
        const made = await native.createPasskey(host, options.challenge, options.user.id, options.user.name, PASSKEY_SALT, theirs, false);
        if (made.result === "excluded") return { ok: false, why: "excluded" };
        if (made.result === "failed") return notAdded("make", made.code);
        if (made.result !== "ok") return { ok: false, why: "cancelled" };
        const refusal: AuthFailure | null = await auth()
          .verifyRegistration({ challengeId, credential: registration(made) })
          .then(({ error }) => error, () => ({}));
        // With no code the server gave no answer of its own, and may have saved it.
        if (refusal && (refusal.code || !(await registered(made.id).catch(() => null)))) return notAdded("save", codeOf(refusal));
        offerNew = false;
        const secret = secretBytes(made.secret);
        return { ok: true, id: made.id, secret, onUse: !secret && made.secretSupported };
      } catch {
        return notAdded("make", "threw");
      }
    },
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
        const made = await native.createPasskey(host, options.challenge, options.user.id, options.user.name, PASSKEY_SALT, theirs, true);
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
    use: secretOfOne,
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
