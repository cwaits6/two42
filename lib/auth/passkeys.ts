import type { AuthPasskeyApi } from "@supabase/supabase-js";
import { logWarn } from "@/lib/log";

/** Longer than this without an answer, and nothing about passkeys shows, so nobody waits for them. */
export const PASSKEYS_WAIT_MS = 3_000;

export const PASSKEY_COPY = {
  signIn: "Sign in with Face ID",
  none: "No passkey? Sign in with your email and password.",
  deleted: "That passkey no longer signs you in. Sign in with your email and password.",
  failed: "Couldn't sign in with your passkey. Try again, or use your password.",
  offer: "Sign in with Face ID next time.",
  add: "Add a passkey",
  notNow: "Not now",
  cancel: "Cancel",
  title: "Passkeys",
  about: "A passkey signs you in with Face ID, a fingerprint or your screen lock. Your password still works.",
  empty: "You have no passkeys.",
  unnamed: "Passkey",
  added: "Passkey added.",
  deletedDone: "Passkey deleted.",
  excluded: "Your password app already has a passkey for two42.",
  full: "You already have 10 passkeys. Delete one first.",
  notAdded: "Couldn't add a passkey. Try again.",
  notDeleted: "Couldn't delete the passkey. Try again.",
  notDeletedAll: "Couldn't delete your passkeys. Try again.",
  delete: "Delete",
  deleteTitle: "Delete this passkey?",
  deleteBody: "It stops signing you in right away. You can still sign in with your password.",
  deleteConfirm: "Delete passkey",
  opensBackup:
    "This passkey also opens your Messages backup. Get a key in the phone app first, or keep the passkey in your password app.",
  deleteAllTitle: "Delete your passkeys too?",
  deleteAllBody: "If someone else got into your account, they may have added a passkey.",
  deleteAllConfirm: "Delete passkeys",
  keepAll: "Keep them",
  unreadTitle: "Couldn't check your passkeys",
  unreadBody: "If someone else got into your account, they may have added a passkey. Try again, or check later in Settings, under Passkeys.",
  tryAgain: "Try again",
  warnTitle: "Restore your messages first?",
  warnBody:
    "A passkey you deleted still opens your Messages backup. A new passkey may replace it in your password app, and the new one won't open the backup. Restore your messages in the phone app or get a key there first.",
} as const;

type Failure = { message?: string; code?: string; status?: number } | null;

/** The part of the Supabase client this file uses. The parameter the functions below take is their caller's own signed-in or signed-out browser client. */
export type PasskeyClient = {
  auth: { passkey: Pick<AuthPasskeyApi, "startAuthentication" | "verifyAuthentication" | "startRegistration" | "verifyRegistration" | "delete"> };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: Failure }>;
};

export type Passkey = { id: string; name: string | null; createdAt: string; lastUsedAt: string | null; opensBackup: boolean };

export type PasskeyState = {
  passkeys: Passkey[];
  /** A passkey gone from the account opens the Messages backup, and none on the account does. */
  deletedOpensBackup: boolean;
  offerDue: boolean;
};

/** What `asked` answers, or `late` when it takes longer than `ms`. The request itself is not stopped. */
async function within<T, L>(ms: number, asked: PromiseLike<T>, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<L>((resolve) => {
    timer = setTimeout(() => resolve(late), ms);
  });
  try {
    return await Promise.race([asked, waited]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether the server has passkeys on; null when it didn't say so soon enough. */
export async function passkeysOn(waitMs: number = PASSKEYS_WAIT_MS): Promise<boolean | null> {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(waitMs),
    });
    if (!response.ok) return null;
    const settings = (await response.json()) as { passkeys_enabled?: unknown } | null;
    return settings?.passkeys_enabled === true;
  } catch {
    return null;
  }
}

/** Whether this browser can use a passkey: its own, or one on a phone nearby. */
export async function canUsePasskeys(): Promise<boolean> {
  if (typeof window === "undefined" || typeof window.PublicKeyCredential !== "function" || !navigator.credentials) return false;
  const api = window.PublicKeyCredential;
  try {
    if (await api.isUserVerifyingPlatformAuthenticatorAvailable()) return true;
  } catch {
    // Asked the other way below.
  }
  try {
    return (await api.getClientCapabilities?.())?.hybridTransport === true;
  } catch {
    return false;
  }
}

/** On at the server and usable in this browser. */
export async function passkeysReady(): Promise<boolean> {
  const [on, can] = await Promise.all([passkeysOn(), canUsePasskeys()]);
  return on === true && can;
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
}

function toBase64Url(bytes: ArrayBuffer): string {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A browser says the same for cancelling, waiting too long and having no passkey. */
const cancelled = (error: unknown) =>
  error instanceof Error && (error.name === "NotAllowedError" || error.name === "AbortError");

const nameOf = (error: unknown) => (error instanceof Error ? error.name : "unknown");

export type SignedIn = { ok: true } | { ok: false; why: "cancelled" | "deleted" | "failed" };

/** Supabase answers a passkey it doesn't know with either. */
const NOT_VERIFIED = new Set(["webauthn_verification_failed", "webauthn_credential_not_found"]);

/**
 * Signs in with any passkey the person picks for this site. The options are
 * copied field by field, so whatever else a server sends, no extension is
 * ever asked for and none is sent back.
 */
export async function signInWithPasskey(client: PasskeyClient): Promise<SignedIn> {
  const failed = (step: string, code: string | undefined): SignedIn => {
    logWarn("Passkey sign-in failed", { code: code ?? "unknown" }, { route: "/login", step });
    return { ok: false, why: "failed" };
  };
  try {
    const started = await client.auth.passkey.startAuthentication();
    if (started.error) return failed("start", started.error.code);
    const { challenge_id: challengeId, options } = started.data;
    let used: PublicKeyCredential | null;
    try {
      used = (await navigator.credentials.get({
        publicKey: {
          challenge: fromBase64Url(options.challenge),
          rpId: options.rpId,
          timeout: options.timeout,
          userVerification: "required",
        },
      })) as PublicKeyCredential | null;
    } catch (error) {
      return cancelled(error) ? { ok: false, why: "cancelled" } : failed("use", nameOf(error));
    }
    if (!used) return { ok: false, why: "cancelled" };
    const answer = used.response as AuthenticatorAssertionResponse;
    const verified = await client.auth.passkey.verifyAuthentication({
      challengeId,
      credential: {
        id: used.id,
        rawId: used.id,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: toBase64Url(answer.clientDataJSON),
          authenticatorData: toBase64Url(answer.authenticatorData),
          signature: toBase64Url(answer.signature),
          ...(answer.userHandle ? { userHandle: toBase64Url(answer.userHandle) } : {}),
        },
      },
    });
    if (!verified.error) return { ok: true };
    const code = (verified.error as { code?: string }).code;
    if (code && NOT_VERIFIED.has(code)) {
      const known = await client.rpc("passkey_registered", { _credential_id: used.id });
      // Only a clear no: a lookup that failed says nothing about the passkey.
      if (!known.error && known.data === false) return { ok: false, why: "deleted" };
    }
    return failed("verify", code);
  } catch (error) {
    return failed("threw", nameOf(error));
  }
}

export type Added = { ok: true } | { ok: false; why: "cancelled" } | { ok: false; why: "refused"; message: string };

const REFUSALS: Partial<Record<string, string>> = {
  too_many_passkeys: PASSKEY_COPY.full,
  webauthn_credential_exists: PASSKEY_COPY.excluded,
};

/** Makes a passkey for the signed-in person. As above, no extension is asked for. */
export async function addPasskey(client: PasskeyClient): Promise<Added> {
  const refused = (step: string, code: string | undefined, message: string = PASSKEY_COPY.notAdded): Added => {
    logWarn("Passkey not added", { code: code ?? "unknown" }, { route: "/settings/passkeys", step });
    return { ok: false, why: "refused", message };
  };
  const answered = (step: string, code: string | undefined) =>
    refused(step, code, code === undefined ? undefined : REFUSALS[code]);
  try {
    const started = await client.auth.passkey.startRegistration();
    if (started.error) return answered("start", (started.error as { code?: string }).code);
    const { challenge_id: challengeId, options } = started.data;
    let made: PublicKeyCredential | null;
    try {
      made = (await navigator.credentials.create({
        publicKey: {
          challenge: fromBase64Url(options.challenge),
          rp: { id: options.rp.id, name: options.rp.name },
          user: { id: fromBase64Url(options.user.id), name: options.user.name, displayName: options.user.displayName },
          pubKeyCredParams: options.pubKeyCredParams.map(({ alg }) => ({ type: "public-key" as const, alg })),
          excludeCredentials: (options.excludeCredentials ?? []).map(({ id }) => ({
            type: "public-key" as const,
            id: fromBase64Url(id),
          })),
          timeout: options.timeout,
          authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
        },
      })) as PublicKeyCredential | null;
    } catch (error) {
      if (cancelled(error)) return { ok: false, why: "cancelled" };
      return nameOf(error) === "InvalidStateError"
        ? { ok: false, why: "refused", message: PASSKEY_COPY.excluded }
        : refused("make", nameOf(error));
    }
    if (!made) return { ok: false, why: "cancelled" };
    const answer = made.response as AuthenticatorAttestationResponse;
    const refusal: Failure = await client.auth.passkey
      .verifyRegistration({
        challengeId,
        credential: {
          id: made.id,
          rawId: made.id,
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: toBase64Url(answer.clientDataJSON),
            attestationObject: toBase64Url(answer.attestationObject),
            transports: (answer.getTransports?.() ?? []) as AuthenticatorTransport[],
          },
        },
      })
      .then(
        ({ error }) => error,
        () => ({}),
      );
    if (!refusal) return { ok: true };
    if (!refusal.code) {
      // The server gave no answer of its own, so it may have saved it.
      const known = await client.rpc("passkey_registered", { _credential_id: made.id });
      if (!known.error && known.data === true) return { ok: true };
    }
    return answered("save", refusal.code);
  } catch (error) {
    return refused("threw", nameOf(error));
  }
}

/** The signed-in person's passkeys and what may be offered, or null when they couldn't be read. */
export async function readPasskeyState(client: PasskeyClient): Promise<PasskeyState | null> {
  try {
    const { data, error } = await client.rpc("own_passkey_state");
    if (error) {
      logWarn("Passkeys could not be read", error, { route: "/settings/passkeys" });
      return null;
    }
    const state = data as {
      passkeys: { id: string; name: string | null; created_at: string; last_used_at: string | null; opens_backup: boolean }[];
      deleted_opens_backup: boolean;
      offer_due: boolean;
    };
    return {
      passkeys: state.passkeys.map((p) => ({
        id: p.id,
        name: p.name,
        createdAt: p.created_at,
        lastUsedAt: p.last_used_at,
        opensBackup: p.opens_backup === true,
      })),
      deletedOpensBackup: state.deleted_opens_backup === true,
      offerDue: state.offer_due === true,
    };
  } catch (error) {
    logWarn("Passkeys could not be read", error, { route: "/settings/passkeys" });
    return null;
  }
}

/** The same, for a step that must not hold the person up: null after `waitMs`. */
export async function readPasskeyStateSoon(client: PasskeyClient, waitMs: number = PASSKEYS_WAIT_MS): Promise<PasskeyState | null> {
  return within(waitMs, readPasskeyState(client), null);
}

/** Uses up the person's one offer; true when it may be shown now. No answer within `waitMs` is a no. */
export async function claimPasskeyOffer(client: PasskeyClient, waitMs: number = PASSKEYS_WAIT_MS): Promise<boolean> {
  try {
    const claim = client.rpc("passkey_offer_claim", { _backup_on_here: false });
    const { data, error } = await within(waitMs, claim, { data: null, error: { code: "timeout" } });
    if (error) logWarn("Passkey offer not claimed", error, { route: "/add-passkey" });
    return !error && data === true;
  } catch (error) {
    logWarn("Passkey offer not claimed", error, { route: "/add-passkey" });
    return false;
  }
}

/**
 * Deletes passkeys from the account; true when none of them is left. One that
 * was already gone counts. The password app is never told: a passkey it keeps
 * may be what opens the person's Messages backup.
 */
export async function deletePasskeys(client: PasskeyClient, ids: string[]): Promise<boolean> {
  let done = true;
  for (const passkeyId of ids) {
    try {
      const { error } = await client.auth.passkey.delete({ passkeyId });
      const { code, status } = (error ?? {}) as { code?: string; status?: number };
      if (!error || status === 404 || code === "webauthn_credential_not_found") continue;
      logWarn("Passkey not deleted", error, { route: "/settings/passkeys" });
    } catch (error) {
      logWarn("Passkey not deleted", error, { route: "/settings/passkeys" });
    }
    done = false;
  }
  return done;
}
