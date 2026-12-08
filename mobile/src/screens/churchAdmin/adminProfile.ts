import { EMAIL_PATTERN } from "@/shared/profileFormEmail";
import { normalizeEmail } from "@/shared/sanitize";

/**
 * The email part of a church admin's save, checked as the web's profile form checks it: someone who
 * can sign in must keep an address, and someone without an account may have none. Sent only when it
 * changed, so a save never rewrites an address nobody touched.
 */
export function emailChange(
  typed: string,
  stored: string | null,
  withoutAccount: boolean,
): { error: string } | { email?: string | null } {
  const email = typed.trim();
  if (!email) {
    if (!withoutAccount) return { error: "Enter an email address." };
  } else if (!EMAIL_PATTERN.test(email)) {
    return { error: "Enter an email address like name@example.com." };
  }
  const next = normalizeEmail(email);
  return next === normalizeEmail(stored) ? {} : { email: next };
}

/** The household part of the save: sent only when it changed; never for someone without an account. */
export function householdChange(chosen: string | null, stored: string | null, withoutAccount: boolean): { family_id?: string | null } {
  if (withoutAccount || chosen === stored) return {};
  return { family_id: chosen };
}
