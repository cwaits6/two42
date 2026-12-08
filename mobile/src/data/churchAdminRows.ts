import { normalizeEmail } from "@/shared/sanitize";

/**
 * The approved invites whose person has not signed up, from rows already narrowed to unused tokens.
 * A member can change their address after signing up, so an invite to an address a member holds is
 * left out too, as the web's Members list does.
 */
export function invitedNotSignedUp<R extends { email: string }>(invites: R[], members: { email: string | null }[]): R[] {
  const memberEmails = new Set(members.map((m) => normalizeEmail(m.email)));
  memberEmails.delete(null);
  return invites.filter((r) => !memberEmails.has(normalizeEmail(r.email)));
}
