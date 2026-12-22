import type { MemberPlace } from "@/data/churchAdminBackend";
import type { FamilyMemberRelationship } from "@/data/types";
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

type Place = { familyId: string | null; relationship: FamilyMemberRelationship | null };

/** The household part of the save, sent only when it changed. The relationship goes with it only for someone without an account, who can't say it themselves. */
export function householdChange(chosen: Place, stored: Place, withoutAccount: boolean): MemberPlace {
  const moved = chosen.familyId !== stored.familyId;
  const related = withoutAccount && chosen.familyId && (moved || chosen.relationship !== stored.relationship) ? chosen.relationship : null;
  return { ...(moved ? { family_id: chosen.familyId } : {}), ...(related ? { relationship: related } : {}) };
}
