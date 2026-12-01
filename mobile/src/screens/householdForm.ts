import type { HouseholdUpdate, OwnHousehold } from "@/data/types";
import { householdUpdates } from "@/shared/householdUpdates";

export const HOUSEHOLD_FIELDS = [
  "family_name",
  "phone_home",
  "address_line1",
  "address_line2",
  "city",
  "state",
  "postal_code",
] as const;

export type HouseholdForm = Record<(typeof HOUSEHOLD_FIELDS)[number], string>;

export function householdForm(household: OwnHousehold): HouseholdForm {
  const form = {} as HouseholdForm;
  for (const field of HOUSEHOLD_FIELDS) form[field] = household[field] ?? "";
  return form;
}

/**
 * The columns that changed, checked and normalised by the web app's own
 * household rules, or the first message they refuse with.
 */
export function householdUpdate(
  form: HouseholdForm,
  original: OwnHousehold,
  userId: string,
): { update: HouseholdUpdate } | { error: string } {
  const body: Record<string, unknown> = {};
  for (const field of HOUSEHOLD_FIELDS) {
    if (form[field].trim() !== (original[field] ?? "")) body[field] = form[field].trim();
  }
  const result = householdUpdates(body, userId);
  if ("error" in result) return { error: result.error };
  return { update: result.updates as HouseholdUpdate };
}
