// Copied from supabase/functions/_shared/records-households.ts in the web app; keep the two in step.
// Holds only the household fields the app's records labels read.

/** The household fields a church admin chooses a setting for; always the members' to change. */
export const HOUSEHOLD_FIELDS = ["address", "phone_home"] as const;
export type HouseholdField = (typeof HOUSEHOLD_FIELDS)[number];
