import type { HouseholdPersonRow } from "@/data/householdMembers";
import type { NewHouseholdPerson, OwnHousehold } from "@/data/types";
import { gradeFor } from "@/shared/grade";
import { isChildWithoutAccount } from "@/shared/household";

import {
  householdSurname,
  newHouseholdPerson,
  NO_GRADE,
  type NewPersonErrors,
  type NewPersonForm,
  type NewPersonRelationship,
} from "./householdForm";

const text = (value: string | number | null) => (value === null ? "" : String(value));

/** The edit form for someone already listed without an account, filled in from what is stored. */
export function editPersonForm(person: HouseholdPersonRow, household: Pick<OwnHousehold, "family_name">, today: Date): NewPersonForm {
  const surname = householdSurname(household);
  return {
    first_name: person.first_name,
    different_last_name: !surname || (person.last_name ?? "") !== surname,
    last_name: person.last_name ?? "",
    preferred_name: person.preferred_name ?? "",
    relationship: person.relationship as NewPersonRelationship,
    grade: gradeFor(person.graduation_year, today)?.toString() ?? NO_GRADE,
    birth_month: text(person.birth_month),
    birth_day: text(person.birth_day),
    birth_year: text(person.birth_year),
    is_class_member: person.is_class_member,
  };
}

/**
 * The person to store after an edit. A grade left as it was keeps the stored
 * graduation year: a year past 12th grade has no option to choose, and saving
 * the form must not clear it.
 */
export function editedHouseholdPerson(
  form: NewPersonForm,
  person: HouseholdPersonRow,
  household: Pick<OwnHousehold, "family_name">,
  today: Date,
): { person: NewHouseholdPerson } | { errors: NewPersonErrors } {
  const result = newHouseholdPerson(form, household, today, person.listed_as_adult);
  if ("errors" in result) return result;
  const untouched = form.grade === editPersonForm(person, household, today).grade;
  return isChildWithoutAccount({ ...person, relationship: form.relationship }) && untouched
    ? { person: { ...result.person, graduation_year: person.graduation_year } }
    : result;
}

/** Whether saving this relationship makes them a child without an account, which they were not before. */
export function becomesChild(person: Pick<HouseholdPersonRow, "relationship" | "claimed_profile_id" | "listed_as_adult">, relationship: string): boolean {
  return isChildWithoutAccount({ ...person, relationship }) && !isChildWithoutAccount(person);
}

/**
 * What changing someone to Child permanently deletes, in a sentence, or null
 * when it deletes nothing. The database clears the year and the invite of
 * anyone who becomes a child without an account.
 */
export function relabelToChildLoss(person: Pick<HouseholdPersonRow, "birth_year">, hasInvite: boolean, name: string): string | null {
  const hasYear = person.birth_year !== null;
  if (!hasYear && !hasInvite) return null;
  const lost = [hasYear && "birth year", hasInvite && "open invite"].filter(Boolean).join(" and ");
  const link = hasInvite ? " The invite link stops working." : "";
  return `Saving deletes ${name}'s ${lost}.${link} This can't be undone.`;
}
