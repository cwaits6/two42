import type { SignedIn } from "@/data/messages/passkey";
import { logError, logWarn } from "@/log";
import { PASSKEY_COPY } from "@/screens/passkeys/passkeyCopy";
import { signOutOtherSessions } from "@/shared/signOutOtherSessions";
import { createStore, type Store } from "@/shared/store";

export type SessionState =
  | { status: "loading" }
  | { status: "signedOut" }
  /** recovering: opened from a password reset link, so the next screen is Set password. */
  | { status: "signedIn"; userId: string; recovering: boolean };

export type AuthEvent = "SIGNED_IN" | "SIGNED_OUT" | "PASSWORD_RECOVERY" | "TOKEN_REFRESHED" | "USER_UPDATED" | "INITIAL_SESSION" | string;

type AuthError = { code?: string; status?: number; name?: string } | null;

/** The part of the Supabase auth client the app uses, so tests and the demo can stand in for it. */
export type AuthPort = {
  getUser(): Promise<{ data: { user: { id: string; email?: string } | null }; error: AuthError }>;
  getSession(): Promise<{ data: { session: { user: { id: string } } | null }; error: AuthError }>;
  onAuthStateChange(
    callback: (event: AuthEvent, session: { user: { id: string } } | null) => void,
  ): { data: { subscription: { unsubscribe(): void } } };
  signInWithPassword(credentials: { email: string; password: string }): Promise<{ error: AuthError }>;
  signOut(options?: { scope: "others" | "local" }): Promise<{ error: unknown }>;
  resetPasswordForEmail(email: string, options: { redirectTo: string }): Promise<{ error: AuthError }>;
  exchangeCodeForSession(code: string): Promise<{ data?: object | null; error: AuthError }>;
  setSession(tokens: { access_token: string; refresh_token: string }): Promise<{ error: AuthError }>;
  updateUser(
    attributes: { password?: string; email?: string },
    options?: { emailRedirectTo?: string },
  ): Promise<{ error: AuthError }>;
};

export type Result = { ok: true } | { ok: false; message: string };

/**
 * Where an opened auth link leads: Set password after a reset link, or a note
 * that the email change is done, or that its other link still has to be opened.
 */
export type LinkResult = { ok: true; next: "setPassword" | "emailChanged" | "emailConfirmedOne" } | { ok: false; message: string };

export const MIN_PASSWORD_LENGTH = 8;

const ROUTE = "/sign-in";

export const messages = {
  badCredentials: "That email and password don't match. Try again, or reset your password.",
  unreachable: "Couldn't reach two42. Check your connection and try again.",
  signInFailed: "Couldn't sign you in. Try again.",
  signInRateLimited: "Couldn't sign you in. Wait a minute, then try again.",
  linkExpired: "This link has expired or was already used. Send a new one.",
  passwordTooShort: `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  passwordsDiffer: "The passwords don't match.",
  pushStillOn:
    "You're signed out, but this phone may still get that account's notifications. To stop them, turn off notifications for two42 in Settings.",
  passwordSaveFailed: "Couldn't save your password. Try again.",
  samePassword: "Choose a password you haven't used here before.",
  weakPassword: "Choose a stronger password: longer, with letters and numbers.",
} as const;

export type SignOutOptions = { deleteMessages?: boolean };

export type SessionStore = Store<SessionState> & {
  /** Restores a saved session and follows sign-in changes. Returns the unsubscribe. */
  start(): Promise<() => void>;
  signIn(email: string, password: string): Promise<Result>;
  /** Cancelling is no failure and has no message. */
  signInWithPasskey(): Promise<{ ok: true } | { ok: false; message: string | null }>;
  /** Whether this phone was just signed in to by typing a password: true once, for the offer of a passkey. */
  takePasswordSignIn(): boolean;
  /**
   * Always signs out of this phone; fails only to say its notifications may still arrive. The person's
   * messages stay locked on it unless `deleteMessages`.
   */
  signOut(options?: SignOutOptions): Promise<Result>;
  /** Forgets the session on this phone and asks the server nothing, for an account that no longer exists. */
  forgetHere(): Promise<void>;
  sendPasswordReset(email: string): Promise<Result>;
  /** Signs in from a two42://auth/callback link: a password reset or an email change confirmation. */
  openAuthLink(url: string): Promise<LinkResult>;
  /** After a reset link, Set password stays open until `finishRecovery`. */
  updatePassword(password: string, confirm: string): Promise<Result>;
  finishRecovery(): void;
};

function isNetworkFailure(error: AuthError): boolean {
  return !!error && (error.name === "AuthRetryableFetchError" || error.status === 0);
}

/**
 * The auth client returns redirectType "recovery" from a reset link's exchange
 * but leaves it out of its declared return type.
 */
function isRecovery(data: object | null | undefined): boolean {
  return !!data && "redirectType" in data && data.redirectType === "recovery";
}

/**
 * Query and fragment parameters of a callback URL, which carries a PKCE code,
 * tokens, or an email change notice. A pair that won't decode is dropped, so a
 * damaged link reads as expired instead of throwing.
 */
export function callbackParams(url: string): Record<string, string> {
  const params: Record<string, string> = {};
  const [beforeHash, hash = ""] = url.split("#", 2);
  const query = beforeHash.includes("?") ? beforeHash.slice(beforeHash.indexOf("?") + 1) : "";
  for (const part of [query, hash]) {
    for (const pair of part.split("&")) {
      if (!pair) continue;
      const [key, value = ""] = pair.split("=", 2);
      try {
        params[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, " "));
      } catch {
        continue;
      }
    }
  }
  return params;
}

export function createSessionStore(
  auth: AuthPort,
  /** beforeSignOut answers false when this phone's notifications could not be stopped. */
  /** forgetDevice drops what this phone kept for a deleted account, with no call to the server. */
  options: {
    redirectTo: string;
    passkeySignIn: () => Promise<SignedIn>;
    beforeSignOut?: (how: SignOutOptions) => Promise<boolean>;
    forgetDevice?: () => Promise<void>;
  },
): SessionStore {
  const store = createStore<SessionState>({ status: "loading" });
  let recovering = false;
  let withPassword = false;

  function signedIn(userId: string) {
    store.set({ status: "signedIn", userId, recovering });
  }

  return {
    ...store,

    async start() {
      const { data: listener } = auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") recovering = true;
        if (session) signedIn(session.user.id);
        else {
          recovering = false;
          withPassword = false;
          store.set({ status: "signedOut" });
        }
      });
      let saved: { user: { id: string } } | null = null;
      try {
        const { data, error } = await auth.getSession();
        if (error) logWarn("Saved session could not be restored", error, { route: ROUTE });
        saved = data.session;
      } catch (error) {
        logError("Saved session could not be read", error, { route: ROUTE });
      }
      if (saved) signedIn(saved.user.id);
      else if (store.get().status === "loading") store.set({ status: "signedOut" });
      return () => listener.subscription.unsubscribe();
    },

    async signIn(email, password) {
      // Set first: the member area can open before the answer comes back here.
      withPassword = true;
      const { error } = await auth.signInWithPassword({ email: email.trim(), password });
      if (!error) return { ok: true };
      withPassword = false;
      if (isNetworkFailure(error)) return { ok: false, message: messages.unreachable };
      if (error.code === "invalid_credentials") return { ok: false, message: messages.badCredentials };
      logWarn("Sign in failed", error, { route: ROUTE });
      return { ok: false, message: error.status === 429 ? messages.signInRateLimited : messages.signInFailed };
    },

    async signInWithPasskey() {
      withPassword = false;
      const done = await options.passkeySignIn();
      if (done.ok) return { ok: true };
      return { ok: false, message: done.why === "cancelled" ? null : PASSKEY_COPY[done.why] };
    },

    takePasswordSignIn() {
      const taken = withPassword;
      withPassword = false;
      return taken;
    },

    async signOut(how = {}) {
      let pushStopped = true;
      try {
        pushStopped = (await options.beforeSignOut?.(how)) ?? true;
      } catch (error) {
        pushStopped = false;
        logWarn("Sign-out cleanup failed", error, { route: ROUTE });
      }
      // No scope signs out every session, so the in-app browser's web session ends too.
      const { error } = await auth.signOut();
      if (error) {
        // A failed revoke leaves the saved session in place, so forget it on this phone regardless.
        logWarn("Sign out failed on the server", error, { route: ROUTE });
        const local = await auth.signOut({ scope: "local" });
        if (local.error) logError("Sign out failed on this phone", local.error, { route: ROUTE });
      }
      recovering = false;
      store.set({ status: "signedOut" });
      return pushStopped ? { ok: true } : { ok: false, message: messages.pushStillOn };
    },

    async forgetHere() {
      try {
        await options.forgetDevice?.();
      } catch (error) {
        logWarn("Sign-out cleanup failed", error, { route: ROUTE });
      }
      try {
        const { error } = await auth.signOut({ scope: "local" });
        if (error) logError("Sign out failed on this phone", error, { route: ROUTE });
      } catch (error) {
        logError("Sign out failed on this phone", error, { route: ROUTE });
      }
      recovering = false;
      store.set({ status: "signedOut" });
    },

    async sendPasswordReset(email) {
      const { error } = await auth.resetPasswordForEmail(email.trim(), { redirectTo: options.redirectTo });
      if (!error) return { ok: true };
      logError("Password reset email failed", error, { route: "/forgot-password" });
      // Auth answers an unknown address with success, so any refusal it sends (a cooldown, a failed
      // send) would tell the caller the account exists. Only an unreachable server is shown.
      return isNetworkFailure(error) ? { ok: false, message: messages.unreachable } : { ok: true };
    },

    async openAuthLink(url) {
      const params = callbackParams(url);
      let error: AuthError = null;
      let recovery = false;
      if (params.error) {
        return { ok: false, message: messages.linkExpired };
      } else if (params.code) {
        const exchanged = await auth.exchangeCodeForSession(params.code);
        error = exchanged.error;
        recovery = isRecovery(exchanged.data);
      } else if (params.access_token && params.refresh_token) {
        ({ error } = await auth.setSession({
          access_token: params.access_token,
          refresh_token: params.refresh_token,
        }));
        recovery = params.type === "recovery";
      } else if (params.message) {
        // With secure email change on, the first of the two links only says it was accepted.
        return { ok: true, next: "emailConfirmedOne" };
      } else {
        return { ok: false, message: messages.linkExpired };
      }
      if (error) {
        logWarn("Auth link could not be used", error, { route: "/auth/callback" });
        return { ok: false, message: isNetworkFailure(error) ? messages.unreachable : messages.linkExpired };
      }
      // Only a reset link leads to Set password; the other link the app sends confirms an email change.
      if (!recovery) return { ok: true, next: "emailChanged" };
      recovering = true;
      const state = store.get();
      if (state.status === "signedIn") signedIn(state.userId);
      return { ok: true, next: "setPassword" };
    },

    async updatePassword(password, confirm) {
      if (password.length < MIN_PASSWORD_LENGTH) return { ok: false, message: messages.passwordTooShort };
      if (password !== confirm) return { ok: false, message: messages.passwordsDiffer };
      const { error } = await auth.updateUser({ password });
      if (error) {
        logError("Password update failed", error, { route: "/update-password" });
        if (error.code === "same_password") return { ok: false, message: messages.samePassword };
        if (error.code === "weak_password") return { ok: false, message: messages.weakPassword };
        return { ok: false, message: isNetworkFailure(error) ? messages.unreachable : messages.passwordSaveFailed };
      }
      // The password is changed either way, so a failure here is logged and never shown.
      const others = await signOutOtherSessions(auth);
      if (others.error) logError("Signing out other sessions after a password change failed", others.error, { route: "/update-password" });
      return { ok: true };
    },

    finishRecovery() {
      recovering = false;
      const state = store.get();
      if (state.status === "signedIn") signedIn(state.userId);
    },
  };
}
