import type { FamilyMemberRelationship, HouseholdUpdate, NewHouseholdPerson, OwnHousehold, OwnProfile } from "@/data/types";
import { birthdayColumns, birthdayErrors, type BirthdayErrors } from "@/shared/birthday";
import { graduationYearFor } from "@/shared/grade";
import { isChildWithoutAccount } from "@/shared/household";
import { householdUpdates } from "@/shared/householdUpdates";
import { nameFieldError, type MemberNameErrors } from "@/shared/nameField";
import { formatPhone, normalizePhone, titleCaseName } from "@/shared/sanitize";

export const HOUSEHOLD_FIELDS = [
  "family_name",
  "phone_home",
  "address_line1",
  "address_line2",
  "city",
  "state",
  "postal_code",
] as const;

/** The household phone choice for a shared home phone; any other choice is the id of the spouse whose mobile it is. */
export const SHARED_PHONE = "shared";

export const ANNIVERSARY_FIELDS = ["anniversary_month", "anniversary_day", "anniversary_year"] as const;

export type HouseholdForm = Record<(typeof HOUSEHOLD_FIELDS)[number] | (typeof ANNIVERSARY_FIELDS)[number], string> & {
  phone_choice: string;
};

const datePart = (value: number | null) => (value === null ? "" : String(value));

export function householdForm(household: OwnHousehold): HouseholdForm {
  const form = { phone_choice: household.phone_profile_id ?? SHARED_PHONE } as HouseholdForm;
  for (const field of HOUSEHOLD_FIELDS) form[field] = household[field] ?? "";
  for (const field of ANNIVERSARY_FIELDS) form[field] = datePart(household[field]);
  return form;
}

/**
 * What the household phone can be, as the web household page offers it: a
 * shared home phone, the member's own mobile, or another spouse's mobile,
 * which only that spouse can choose and so is offered only once chosen.
 */
export function phoneChoices(household: OwnHousehold, profile: OwnProfile): { value: string; label: string }[] {
  const mine = profile.phone_mobile || household.phone_profile_id === profile.id;
  return [
    { value: SHARED_PHONE, label: "Shared home phone" },
    ...(household.canEdit && mine
      ? [{ value: profile.id, label: profile.phone_mobile ? `My mobile, ${formatPhone(profile.phone_mobile)}` : "My mobile" }]
      : []),
    ...(household.phone_profile_id && household.phone_profile_id !== profile.id
      ? [{ value: household.phone_profile_id, label: household.phoneOwner?.label ?? "Spouse’s mobile" }]
      : []),
  ];
}

/**
 * The columns that changed, checked and normalised by the web app's own
 * household rules, or the first message they refuse with. The home phone is
 * sent only with a shared choice, and the choice only when it changed.
 */
export function householdUpdate(
  form: HouseholdForm,
  original: OwnHousehold,
  userId: string,
): { update: HouseholdUpdate } | { error: string } {
  const choice = form.phone_choice === SHARED_PHONE ? null : form.phone_choice;
  const body: Record<string, unknown> = {};
  for (const field of HOUSEHOLD_FIELDS) {
    if (field === "phone_home" && choice !== null) continue;
    const typed = form[field].trim();
    // A number shown formatted is the same number as the one stored.
    const same =
      field === "phone_home" && typed && original.phone_home
        ? normalizePhone(typed) === normalizePhone(original.phone_home)
        : typed === (original[field] ?? "");
    if (!same) body[field] = typed;
  }
  if (choice !== original.phone_profile_id) {
    body.phone_profile_id = choice;
    if (choice === null) body.phone_home = form.phone_home.trim();
  }
  // The anniversary is one date: its three parts are judged and stored together.
  if (ANNIVERSARY_FIELDS.some((field) => form[field].trim() !== datePart(original[field]))) {
    for (const field of ANNIVERSARY_FIELDS) body[field] = form[field].trim();
  }
  const result = householdUpdates(body, userId);
  if ("error" in result) return { error: result.error };
  return { update: result.updates as HouseholdUpdate };
}

export type NewPersonRelationship = Exclude<FamilyMemberRelationship, "primary">;

export const NEW_PERSON_RELATIONSHIPS: { value: NewPersonRelationship; label: string }[] = [
  { value: "child", label: "Child" },
  { value: "spouse", label: "Spouse" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "other", label: "Other" },
];

export const NO_GRADE = "none";

/** The add-person form's fields, as typed. */
export type NewPersonForm = {
  first_name: string;
  different_last_name: boolean;
  last_name: string;
  preferred_name: string;
  relationship: NewPersonRelationship;
  /** A grade number, or NO_GRADE. */
  grade: string;
  birth_month: string;
  birth_day: string;
  birth_year: string;
  is_class_member: boolean;
};

export type NewPersonErrors = MemberNameErrors & BirthdayErrors;

/** The household's surname, which a new person's last name defaults to. */
export function householdSurname(household: Pick<OwnHousehold, "family_name">): string {
  return household.family_name.replace(/\s+family$/i, "").trim();
}

export function newPersonForm(household: Pick<OwnHousehold, "family_name">): NewPersonForm {
  return {
    first_name: "",
    different_last_name: !householdSurname(household),
    last_name: "",
    preferred_name: "",
    relationship: "child",
    grade: NO_GRADE,
    birth_month: "",
    birth_day: "",
    birth_year: "",
    is_class_member: false,
  };
}

/**
 * The person to store, checked the way the web household page checks them.
 * A child has no birth year and their grade is kept as the graduation year
 * it implies, so it moves up on its own. `today` is the church's calendar
 * date as a local-midnight Date. `listedAsAdult` is someone a church admin
 * invited, who has an adult's birth year and no grade even as Child.
 */
export function newHouseholdPerson(
  form: NewPersonForm,
  household: Pick<OwnHousehold, "family_name">,
  today: Date,
  listedAsAdult = false,
): { person: NewHouseholdPerson } | { errors: NewPersonErrors } {
  const surname = householdSurname(household);
  const child = isChildWithoutAccount({ relationship: form.relationship, listed_as_adult: listedAsAdult });
  const first = titleCaseName(form.first_name);
  const last = surname && !form.different_last_name ? surname : titleCaseName(form.last_name);
  const preferred = titleCaseName(form.preferred_name);
  const birthday = { month: form.birth_month.trim(), day: form.birth_day.trim(), year: child ? "" : form.birth_year.trim() };

  const errors: NewPersonErrors = {};
  const names = {
    first_name: nameFieldError(first, "first name", true),
    last_name: nameFieldError(last, "last name", false),
    preferred_name: nameFieldError(preferred, "preferred name", false),
  };
  for (const [field, message] of Object.entries(names)) {
    if (message) errors[field as keyof MemberNameErrors] = message;
  }
  Object.assign(errors, birthdayErrors(birthday, today));
  if (Object.keys(errors).length > 0) return { errors };

  return {
    person: {
      first_name: first ?? "",
      last_name: last || null,
      preferred_name: preferred || null,
      relationship: form.relationship,
      ...birthdayColumns(birthday),
      graduation_year: child && form.grade !== NO_GRADE ? graduationYearFor(Number(form.grade), today) : null,
      is_class_member: form.is_class_member,
    },
  };
}
