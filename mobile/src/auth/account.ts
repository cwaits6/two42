import { ReadError } from "@/data/backend";
import { logError } from "@/log";
import { normalizeEmail } from "@/shared/sanitize";
import { signOutOtherSessions } from "@/shared/signOutOtherSessions";

import { MIN_PASSWORD_LENGTH, type AuthPort } from "./session";

// The copy, rules and order below are the web's sign-in and security card's; account.test.ts checks the copy against it.

/** Auth refuses a second recovery email to one account within this window. */
export const RESET_RESEND_WAIT_MS = 60_000;
export const RESET_SENT = "We've emailed you a link to reset your password.";
export const RESET_TOO_SOON =
  "We just emailed you a link. Check your email, or wait a minute before asking for another.";

export const accountMessages = {
  currentMissing: "Enter your current password.",
  newTooShort: `Enter a new password of at least ${MIN_PASSWORD_LENGTH} characters.`,
  confirmDiffers: "Type the same new password again.",
  wrongCurrent: "That isn't your current password. Try again.",
  emailInvalid: "Enter an email address like name@example.com.",
  emailSame: "Enter an address other than the one you use now.",
  passwordChanged: "Password changed.",
  emailLinksSent: "Confirmation links sent to both addresses.",
  passwordChangeFailed: "Couldn't change your password. Try again.",
  emailChangeFailed: "Couldn't start the email change. Try again.",
} as const;

export const passwordHint =
  `At least ${MIN_PASSWORD_LENGTH} characters. Tip: a short phrase of a few unrelated words with a number or symbol is easy to remember and very strong.`;
export const emailHint =
  "We'll email a confirmation link to your old and your new address. The change happens once you open both.";

const ROUTE = "/settings";

// The pattern a browser's type=email field checks, which is the web form's rule.
const EMAIL_SHAPE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

export type PasswordField = "current" | "next" | "confirm";
export type PasswordErrors = Partial<Record<PasswordField, string>>;

export type ResetNotice = { kind: "sent" | "wait" | "notSent"; text: string };

export type PasswordResult = { ok: true } | { ok: false; errors: PasswordErrors } | { ok: false; message: string };
export type EmailResult = { ok: true } | { ok: false; error: string } | { ok: false; message: string };

export function passwordErrors(current: string, next: string, confirm: string): PasswordErrors {
  const found: PasswordErrors = {};
  if (!current) found.current = accountMessages.currentMissing;
  if (next.length < MIN_PASSWORD_LENGTH) found.next = accountMessages.newTooShort;
  else if (next !== confirm) found.confirm = accountMessages.confirmDiffers;
  return found;
}

/** The normalized new address, or the message that refuses it. */
export function checkNewEmail(raw: string, signInEmail: string): { email: string } | { error: string } {
  const email = normalizeEmail(raw);
  if (!email || !EMAIL_SHAPE.test(email)) return { error: accountMessages.emailInvalid };
  if (email === signInEmail.toLowerCase()) return { error: accountMessages.emailSame };
  return { email };
}

const NEXT_STEP: Partial<Record<number, string>> = {
  401: "Sign in again, then try again.",
  403: "You don't have permission to do that.",
  429: "Wait a minute, then try again.",
};

/** The web's failure line: "Couldn't {action}." and what to do next. */
function couldnt(action: string, failure: number | "network"): string {
  if (failure === "network") return `Couldn't ${action}. Check your connection and try again.`;
  return `Couldn't ${action}. ${NEXT_STEP[failure] ?? "Try again."}`;
}

export type Account = ReturnType<typeof createAccount>;

/** The signed-in member's sign-in address and password, as the web's Settings changes them. */
export function createAccount(
  auth: Pick<AuthPort, "getUser" | "signInWithPassword" | "updateUser" | "signOut" | "resetPasswordForEmail">,
  options: { redirectTo: string; now?: () => number },
) {
  const now = options.now ?? Date.now;
  // Keyed by address: the service outlives a sign-out, so another member on this device has their own wait.
  const resetSent = new Map<string, number>();

  return {
    /** The auth sign-in address, which an admin edit to the profile address leaves unchanged. */
    async signInEmail(): Promise<string> {
      const { data, error } = await auth.getUser();
      const email = data.user?.email;
      if (error || !email) throw new ReadError(logError("Sign-in address read failed", error, { route: ROUTE }), error);
      return email;
    },

    async changePassword(signInEmail: string, current: string, next: string, confirm: string): Promise<PasswordResult> {
      const errors = passwordErrors(current, next, confirm);
      if (Object.keys(errors).length > 0) return { ok: false, errors };
      const verify = await auth.signInWithPassword({ email: signInEmail, password: current });
      if (verify.error?.code === "invalid_credentials") return { ok: false, errors: { current: accountMessages.wrongCurrent } };
      if (verify.error) {
        logError("Failed to check the current password", verify.error, { route: ROUTE });
        return { ok: false, message: couldnt("change your password", verify.error.status || "network") };
      }
      const { error } = await auth.updateUser({ password: next });
      if (error) {
        logError("Failed to change the password", error, { route: ROUTE });
        return { ok: false, message: accountMessages.passwordChangeFailed };
      }
      // The password is changed either way, so a failure here is logged and never shown.
      const others = await signOutOtherSessions(auth);
      if (others.error) logError("Signing out other sessions after a password change failed", others.error, { route: ROUTE });
      return { ok: true };
    },

    async changeEmail(signInEmail: string, raw: string): Promise<EmailResult> {
      const checked = checkNewEmail(raw, signInEmail);
      if ("error" in checked) return { ok: false, error: checked.error };
      const { error } = await auth.updateUser({ email: checked.email }, { emailRedirectTo: options.redirectTo });
      if (error) {
        logError("Failed to start the email change", error, { route: ROUTE });
        return { ok: false, message: accountMessages.emailChangeFailed };
      }
      return { ok: true };
    },

    /** Unlike the signed-out reset, refusals are shown: the caller already knows the account exists. */
    async sendResetLink(signInEmail: string): Promise<ResetNotice> {
      const address = signInEmail.trim().toLowerCase();
      for (const [sent, at] of resetSent) if (now() - at >= RESET_RESEND_WAIT_MS) resetSent.delete(sent);
      if (resetSent.has(address)) return { kind: "wait", text: RESET_TOO_SOON };
      const { error } = await auth.resetPasswordForEmail(signInEmail, { redirectTo: options.redirectTo });
      if (error?.status === 429) return { kind: "wait", text: RESET_TOO_SOON };
      if (error) {
        logError("Failed to send the password link", error, { route: ROUTE });
        const failure = error.status || "network";
        return { kind: "notSent", text: couldnt("send the reset link", failure) };
      }
      resetSent.set(address, now());
      return { kind: "sent", text: RESET_SENT };
    },
  };
}
