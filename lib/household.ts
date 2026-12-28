import type { Profile } from "@/lib/types";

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

export const CHILD_INVITE_REFUSED =
  "A child listed here can't be invited to their own account, since accounts are for people signing up for themselves.";

/** The profile fields the My household list renders; the type and the read below both come from this list. */
const HOUSEHOLD_SUMMARY_FIELDS = [
  "id",
  "first_name",
  "last_name",
  "preferred_name",
  "suffix",
  "relationship",
  "gender",
  "role",
  "avatar_url",
  "phone_mobile",
] as const satisfies readonly (keyof Profile)[];

/**
 * Fields shown for household members the viewer can't open the edit sheet for.
 * The mobile is there for the household phone, which can be a spouse's number.
 */
export type HouseholdSummary = Pick<Profile, (typeof HOUSEHOLD_SUMMARY_FIELDS)[number]> & HasLogin;

/**
 * What a viewer who can't edit the household reads of its other members. The page
 * names the same columns as a literal, which the profiles read guard requires.
 */
export const HOUSEHOLD_SUMMARY_COLUMNS = [...HOUSEHOLD_SUMMARY_FIELDS, "has_login"].join(", ");

/** Whether someone in the household can sign in; a member a leader added can't. */
export interface HasLogin {
  has_login: boolean;
}

/** The form was opened on a household or person that has since changed; nothing was saved. */
export const HOUSEHOLD_CHANGED = "Your household changed. Go back and open it again.";
