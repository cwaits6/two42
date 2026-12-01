import type { OwnProfile, ProfileUpdate } from "@/data/types";
import { birthdayColumns, birthdayErrors } from "@/shared/birthday";
import { nameFieldError } from "@/shared/nameField";
import { normalizePhone, titleCaseName, trimText } from "@/shared/sanitize";

/** The edit form's fields, all as typed. */
export type ProfileForm = {
  first_name: string;
  last_name: string;
  preferred_name: string;
  phone_mobile: string;
  phone_home: string;
  phone_work: string;
  birth_month: string;
  birth_day: string;
  birth_year: string;
  occupation: string;
  employer: string;
  hide_email: boolean;
  is_unlisted: boolean;
};

export type ProfileFormErrors = Partial<Record<keyof ProfileForm, string>>;

const text = (value: string | number | null | undefined) => (value == null ? "" : String(value));

export function profileForm(profile: OwnProfile): ProfileForm {
  return {
    first_name: text(profile.first_name),
    last_name: text(profile.last_name),
    preferred_name: text(profile.preferred_name),
    phone_mobile: text(profile.phone_mobile),
    phone_home: text(profile.phone_home),
    phone_work: text(profile.phone_work),
    birth_month: text(profile.birth_month),
    birth_day: text(profile.birth_day),
    birth_year: text(profile.birth_year),
    occupation: text(profile.occupation),
    employer: text(profile.employer),
    hide_email: profile.hide_email,
    is_unlisted: profile.is_unlisted,
  };
}

/**
 * The columns that changed, or what is wrong by field. Names are title-cased
 * and phones stored as E.164, the same way the web profile form saves them.
 * Unchanged columns are left out, so a save never rewrites a field the
 * church's records sync owns unless the member changed it.
 */
export function profileUpdate(
  form: ProfileForm,
  original: OwnProfile,
): { update: ProfileUpdate } | { errors: ProfileFormErrors } {
  const errors: ProfileFormErrors = {};
  const first = titleCaseName(form.first_name);
  const last = titleCaseName(form.last_name);
  const preferred = titleCaseName(form.preferred_name);
  const nameErrors = {
    first_name: nameFieldError(first, "first name", true),
    last_name: nameFieldError(last, "last name", false),
    preferred_name: nameFieldError(preferred, "preferred name", false),
  };
  for (const [field, message] of Object.entries(nameErrors)) {
    if (message) errors[field as keyof ProfileForm] = message;
  }

  const phones = {} as Pick<ProfileUpdate, "phone_mobile" | "phone_home" | "phone_work">;
  for (const field of ["phone_mobile", "phone_home", "phone_work"] as const) {
    const typed = form[field].trim();
    const phone = normalizePhone(typed);
    if (typed && !phone) errors[field] = "Enter a valid phone number.";
    phones[field] = phone;
  }

  const birthday = { month: form.birth_month.trim(), day: form.birth_day.trim(), year: form.birth_year.trim() };
  Object.assign(errors, birthdayErrors(birthday));

  if (Object.keys(errors).length > 0) return { errors };
  const next: ProfileUpdate = {
      first_name: first,
      last_name: last,
      preferred_name: preferred,
      ...phones,
      ...birthdayColumns(birthday),
      occupation: trimText(form.occupation),
      employer: trimText(form.employer),
      hide_email: form.hide_email,
      is_unlisted: form.is_unlisted,
  };
  const update: ProfileUpdate = {};
  for (const [key, value] of Object.entries(next) as [keyof ProfileUpdate, unknown][]) {
    if (original[key] !== value) (update as Record<string, unknown>)[key] = value;
  }
  return { update };
}
