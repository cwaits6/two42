import { ReadError } from "@/data/backend";
import type { MessagesBackend } from "@/data/messages/types";
import type { Added, Passkeys, SignedIn } from "@/data/messages/passkey";
import type { Viewer } from "@/data/types";
import { logError, logWarn } from "@/log";
import { within } from "@/shared/within";

/** Longer than this without an answer, and nothing about passkeys shows, so nobody waits for them. */
export const PASSKEYS_WAIT_MS = 3_000;

const LIST_ROUTE = "/profile/passkeys";

export type Passkey = { id: string; name: string | null; createdAt: string; lastUsedAt: string | null; opensBackup: boolean };

export type PasskeyState = {
  passkeys: Passkey[];
  /** A passkey gone from the account opens the Messages backup, and none on the account does. */
  deletedOpensBackup: boolean;
  offerDue: boolean;
};

/** `opensBackup` is null while this phone keeps no backup, so there was none to open. */
export type PasskeyAdded = { ok: true; opensBackup: boolean | null } | Extract<Added, { ok: false }>;

/** Signing in with a passkey, and the passkeys on the person's account. */
export type PasskeyBackend = {
  /** `on`: the server has passkeys on, null when it couldn't be told. `can`: this phone can make and use one. */
  ready(): Promise<{ on: boolean | null; can: boolean }>;
  signIn(): Promise<SignedIn>;
  /** Drops what signing in with a passkey left in memory for the Messages backup. */
  forgetSignIn(): void;
  /** The signed-in person's passkeys. Throws ReadError. */
  state(): Promise<PasskeyState>;
  /** Uses up the person's one offer; true when it may be shown now. */
  claimOffer(viewer: Viewer | null): Promise<boolean>;
  /** Makes a passkey, and lets it open the Messages backup when this phone keeps one. */
  add(viewer: Viewer | null): Promise<PasskeyAdded>;
  /** True when none of them is left on the account. Nothing tells the password app: a passkey it keeps may open the person's backup. */
  delete(ids: string[]): Promise<boolean>;
};

type Failure = { code?: string; status?: number } | null;

export type PasskeyDb = {
  auth: { passkey: { delete(params: { passkeyId: string }): Promise<{ error: Failure }> } };
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: Failure }>;
};

type Settings = { url: string; key: string };

/** Whether the server has passkeys on; null when it didn't say so soon enough. */
export async function passkeysOn({ url, key }: Settings, request: typeof fetch = fetch): Promise<boolean | null> {
  const controller = new AbortController();
  const asked = (async () => {
    const response = await request(`${url}/auth/v1/settings`, { headers: { apikey: key }, signal: controller.signal });
    if (!response.ok) return null;
    return ((await response.json()) as { passkeys_enabled?: unknown } | null)?.passkeys_enabled === true;
  })().catch(() => null);
  try {
    return await within(PASSKEYS_WAIT_MS, asked, null);
  } finally {
    controller.abort();
  }
}

export function createPasskeyBackend(
  db: PasskeyDb,
  passkeys: Passkeys,
  messages: Pick<MessagesBackend, "backupOnHere" | "openBackupWith">,
  settings: Settings,
): PasskeyBackend {
  return {
    async ready() {
      return { on: await passkeysOn(settings), can: passkeys.available() };
    },

    signIn: () => passkeys.signIn(),
    forgetSignIn: () => passkeys.forgetSignIn(),

    async state() {
      const { data, error } = await db.rpc("own_passkey_state");
      if (error || !data) {
        throw new ReadError(logError("Passkeys could not be read", error ?? { code: "no_rows" }, { route: LIST_ROUTE }), error);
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
    },

    async claimOffer(viewer) {
      try {
        const here = viewer ? await within(PASSKEYS_WAIT_MS, messages.backupOnHere(viewer), null) : false;
        // Not used up while their messages are locked: a passkey added now couldn't open the backup.
        if (here === null || here === "locked") return false;
        const claim = db.rpc("passkey_offer_claim", { _backup_on_here: here });
        const { data, error } = await within(PASSKEYS_WAIT_MS, claim, { data: null, error: { code: "timeout" } });
        if (error) logWarn("Passkey offer not claimed", error, { route: "/" });
        return !error && data === true;
      } catch (error) {
        logWarn("Passkey offer not claimed", error, { route: "/" });
        return false;
      }
    },

    async add(viewer) {
      const added = await passkeys.add();
      if (!added.ok) return added;
      const { id } = added;
      // The passkey is on the account whatever happens next, so nothing below may answer that it isn't.
      // One that can't be told is tried, so the person is never left thinking it opens a backup it doesn't.
      const here = viewer ? await messages.backupOnHere(viewer).catch(() => true) : false;
      if (!viewer || !here) return { ok: true, opensBackup: null };
      if (here === "locked") return { ok: true, opensBackup: false };
      let { secret } = added;
      if (!secret && added.onUse) {
        const used = await passkeys.use([id]);
        if (used.ok) secret = used.secret;
      }
      return { ok: true, opensBackup: secret ? await messages.openBackupWith(viewer, { id, secret }).catch(() => false) : false };
    },

    async delete(ids) {
      let done = true;
      for (const passkeyId of ids) {
        try {
          const { error } = await db.auth.passkey.delete({ passkeyId });
          if (!error || error.status === 404 || error.code === "webauthn_credential_not_found") continue;
          logWarn("Passkey not deleted", error, { route: LIST_ROUTE });
        } catch (error) {
          logWarn("Passkey not deleted", error, { route: LIST_ROUTE });
        }
        done = false;
      }
      return done;
    },
  };
}
