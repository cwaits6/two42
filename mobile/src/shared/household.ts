// Copied from lib/household.ts in the web app; keep the two in step.
import type { OwnProfile as Profile } from "@/data/types";

/** Only the primary or spouse in a household can edit another enrolled member's profile. */
export function canEditSpouseProfiles(profile: Pick<Profile, "relationship">): boolean {
  return profile.relationship === "primary" || profile.relationship === "spouse";
}

/**
 * A child with an account is an adult child. is_child_without_account() is the
 * same rule in SQL; household.test.ts fails if the two disagree on its cases.
 */
export function isChildWithoutAccount(person: {
  relationship: string | null;
  claimed_profile_id?: string | null;
}): boolean {
  return person.relationship === "child" && !person.claimed_profile_id;
}
