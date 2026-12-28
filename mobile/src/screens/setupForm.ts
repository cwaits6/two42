import type { SetupPerson, SetupSave } from "@/data/setupWrites";
import type { OwnProfile } from "@/data/types";
import { anniversaryColumns, anniversaryErrors, birthdayColumns, birthdayErrors, type DateParts } from "@/shared/birthday";
import type { JoinRelationship } from "@/shared/household";
import { nameFieldError } from "@/shared/nameField";
import { normalizePhone, titleCaseName } from "@/shared/sanitize";

import { NEW_PERSON_RELATIONSHIPS } from "./householdForm";
import { profileForm, type ProfileForm, type ProfileLocks } from "./profileForm";

/** First-time setup's steps, in the web wizard's order; each name is its screen's title. */
export const SETUP_STEPS = ["About you", "Gender", "Contact", "Household", "Work"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The profile form's fields that setup asks for, all as typed. */
export type SetupFields = Pick<
  ProfileForm,
  | "first_name"
  | "last_name"
  | "preferred_name"
  | "birth_month"
  | "birth_day"
  | "birth_year"
  | "gender"
  | "phone_mobile"
  | "phone_home"
  | "phone_work"
  | "hide_email"
  | "occupation"
  | "employer"
>;

/** Messages keyed by the field they belong to, in the order the fields appear. */
export type SetupErrors = Record<string, string>;

export function setupFields(profile: OwnProfile): SetupFields {
  const form = profileForm(profile, null);
  return {
    first_name: form.first_name,
    last_name: form.last_name,
    preferred_name: form.preferred_name,
    birth_month: form.birth_month,
    birth_day: form.birth_day,
    birth_year: form.birth_year,
    gender: form.gender,
    phone_mobile: form.phone_mobile,
    phone_home: form.phone_home,
    phone_work: form.phone_work,
    hide_email: form.hide_email,
    occupation: form.occupation,
    employer: form.employer,
  };
}

const parts = (month: string, day: string, year: string): DateParts => ({
  month: month.trim(),
  day: day.trim(),
  year: year.trim(),
});

function addNameError(found: SetupErrors, field: string, message: string | undefined) {
  if (message) found[field] = message;
}

export function aboutYouErrors(
  fields: Pick<SetupFields, "first_name" | "last_name" | "preferred_name" | "birth_month" | "birth_day" | "birth_year">,
): SetupErrors {
  const found: SetupErrors = {};
  addNameError(found, "first_name", nameFieldError(titleCaseName(fields.first_name), "first name", true));
  addNameError(found, "last_name", nameFieldError(titleCaseName(fields.last_name), "last name", true));
  addNameError(found, "preferred_name", nameFieldError(titleCaseName(fields.preferred_name), "preferred name", false));
  return { ...found, ...birthdayErrors(parts(fields.birth_month, fields.birth_day, fields.birth_year)) };
}

export function contactErrors(fields: Pick<SetupFields, "phone_mobile" | "phone_home" | "phone_work">): SetupErrors {
  const found: SetupErrors = {};
  for (const field of ["phone_mobile", "phone_home", "phone_work"] as const) {
    if (fields[field] && !normalizePhone(fields[field])) found[field] = "Enter a valid phone number.";
  }
  return found;
}

/**
 * `anniversary` is given only while a spouse is being added. `relationship` is
 * given only for a household joined here, and is null until one is chosen.
 */
export function householdErrors(resolved: boolean, anniversary?: DateParts, relationship?: JoinRelationship | null): SetupErrors {
  if (!resolved) return { household: "Find your household, or add a new one." };
  if (relationship === null) return { relationship: "Choose your relationship." };
  return anniversary ? anniversaryErrors(parts(anniversary.month, anniversary.day, anniversary.year)) : {};
}

export type SetupRelationship = SetupPerson["relationship"];

/** The add-a-person form's fields, as typed. */
export interface PersonDraft {
  first_name: string;
  last_name: string;
  birth_month: string;
  birth_day: string;
  birth_year: string;
}

export const EMPTY_PERSON: PersonDraft = { first_name: "", last_name: "", birth_month: "", birth_day: "", birth_year: "" };

/** Someone added during setup and not stored until it finishes. */
export interface PendingPerson extends PersonDraft {
  key: string;
  relationship: SetupRelationship;
}

export const ADDABLE: { relationship: SetupRelationship; label: string }[] = [
  { relationship: "spouse", label: "Add spouse" },
  { relationship: "child", label: "Add child" },
  { relationship: "parent", label: "Add parent" },
  { relationship: "other", label: "Add someone else" },
];

export const addLabel = (relationship: string): string =>
  ADDABLE.find((choice) => choice.relationship === relationship)?.label ?? "Add person";

export const relationshipLabel = (relationship: string): string =>
  NEW_PERSON_RELATIONSHIPS.find((choice) => choice.value === relationship)?.label ?? "Other";

export function personErrors(draft: PersonDraft): SetupErrors {
  const found: SetupErrors = {};
  addNameError(found, "first_name", nameFieldError(titleCaseName(draft.first_name), "first name", true));
  addNameError(found, "last_name", nameFieldError(titleCaseName(draft.last_name), "last name", false));
  return { ...found, ...birthdayErrors(parts(draft.birth_month, draft.birth_day, draft.birth_year)) };
}

/** A checked draft as the list shows it and setup stores it. A child's birth year is never kept. */
export function pendingPerson(draft: PersonDraft, relationship: SetupRelationship, key: string): PendingPerson {
  return {
    key,
    relationship,
    first_name: titleCaseName(draft.first_name) ?? "",
    last_name: titleCaseName(draft.last_name) ?? "",
    birth_month: draft.birth_month.trim(),
    birth_day: draft.birth_day.trim(),
    birth_year: relationship === "child" ? "" : draft.birth_year.trim(),
  };
}

/** Shown after "Profile set up." when the household record kept a birthday the member removed. */
export const CLAIMED_BIRTHDAY_KEPT = "The household still lists this birthday. A church admin can remove it.";

/** The last name as it is saved, which the household search and a new household's name use. */
export function setupSurname(lastName: string): string {
  return titleCaseName(lastName) ?? lastName.trim();
}

/** The household search matches names of this form. */
export const newHouseholdName = (surname: string): string => `${surname} Family`;

/**
 * What Finish setup stores, built the way the web wizard builds it: names
 * title-cased, phones as E.164, and a detail the church's records lock left
 * out. `stored` holds the keys of the people an earlier attempt already
 * stored, which a retry need not send again.
 */
export function setupSave(
  fields: SetupFields,
  original: Pick<OwnProfile, "birth_month">,
  locks: ProfileLocks,
  household: { id: string; joined: boolean; relationship: JoinRelationship | null },
  people: PendingPerson[],
  stored: ReadonlySet<string>,
  anniversary: DateParts,
): SetupSave {
  const birthday = birthdayColumns(parts(fields.birth_month, fields.birth_day, fields.birth_year));
  const hasSpouse = people.some((person) => person.relationship === "spouse");
  const phone = (value: string) => (value ? normalizePhone(value) : null);
  return {
    profile: {
      ...(locks.name
        ? {}
        : { first_name: titleCaseName(fields.first_name) ?? "", last_name: titleCaseName(fields.last_name) ?? "" }),
      preferred_name: titleCaseName(fields.preferred_name),
      ...birthday,
      phone_mobile: phone(fields.phone_mobile),
      phone_home: phone(fields.phone_home),
      phone_work: phone(fields.phone_work),
      hide_email: fields.hide_email,
      ...(locks.gender ? {} : { gender: fields.gender }),
      family_id: household.id,
      // Written with the household: a new account starts as Primary, which would give the person a Primary's rights in one they joined.
      ...(household.joined && household.relationship ? { relationship: household.relationship } : {}),
      occupation: fields.occupation.trim() || null,
      employer: fields.employer.trim() || null,
    },
    // A profile that was already blank removes nothing: the household record can hold a date the household entered.
    removesBirthday: original.birth_month !== null && birthday.birth_month === null,
    anniversary:
      hasSpouse && anniversary.month.trim()
        ? anniversaryColumns(parts(anniversary.month, anniversary.day, anniversary.year))
        : null,
    people: people
      .filter((person) => !stored.has(person.key))
      .map((person) => ({
        key: person.key,
        first_name: person.first_name,
        last_name: person.last_name || null,
        ...birthdayColumns(parts(person.birth_month, person.birth_day, person.birth_year)),
        relationship: person.relationship,
      })),
  };
}
