// Copied from lib/household.ts in the web app; keep the two in step.
import type { OwnProfile as Profile } from "@/data/types";

/**
 * Who can change a household: its details, the people listed in it, and who is
 * linked to it. The household routes refuse on this and the Household tab shows
 * its forms by it; householdAccess.test.ts fails if the two disagree.
 * is_household_manager() is the same rule in SQL.
 */
export function canChangeHousehold(profile: { relationship: string | null }): boolean {
  return profile.relationship === "primary" || profile.relationship === "spouse";
}

/** Only the primary or spouse in a household can edit another enrolled member's profile. */
export function canEditSpouseProfiles(profile: Pick<Profile, "relationship">): boolean {
  return canChangeHousehold(profile);
}

/** What someone joining or invited into a household can be: Primary comes only from adding one, or from Edit member. */
export const JOIN_RELATIONSHIPS = [
  { value: "child", label: "Child" },
  { value: "spouse", label: "Spouse" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
] as const;

export type JoinRelationship = (typeof JOIN_RELATIONSHIPS)[number]["value"];

export function isJoinRelationship(value: unknown): value is JoinRelationship {
  return JOIN_RELATIONSHIPS.some((r) => r.value === value);
}

/**
 * A child with an account is an adult child, and so is one a church admin's
 * invite listed. is_child_without_account() is the same rule in SQL;
 * household.test.ts fails if the two disagree on its cases.
 */
export function isChildWithoutAccount(person: {
  relationship: string | null;
  claimed_profile_id?: string | null;
  listed_as_adult?: boolean | null;
}): boolean {
  return person.relationship === "child" && !person.claimed_profile_id && !person.listed_as_adult;
}
