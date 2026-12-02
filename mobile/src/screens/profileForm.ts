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

function normalized(form: ProfileForm): ProfileUpdate {
  const birthday = { month: form.birth_month.trim(), day: form.birth_day.trim(), year: form.birth_year.trim() };
  return {
    first_name: titleCaseName(form.first_name),
    last_name: titleCaseName(form.last_name),
    preferred_name: titleCaseName(form.preferred_name),
    phone_mobile: normalizePhone(form.phone_mobile.trim()),
    phone_home: normalizePhone(form.phone_home.trim()),
    phone_work: normalizePhone(form.phone_work.trim()),
    ...birthdayColumns(birthday),
    occupation: trimText(form.occupation),
    employer: trimText(form.employer),
    hide_email: form.hide_email,
    is_unlisted: form.is_unlisted,
  };
}

/**
 * The columns that changed, or what is wrong by field. Names are title-cased
 * and phones stored as E.164, the same way the web profile form saves them.
 * Each field is compared with the stored value normalized the same way, so a
 * save never rewrites a field the church's records sync owns unless the
 * member changed it.
 */
export function profileUpdate(
  form: ProfileForm,
  original: OwnProfile,
): { update: ProfileUpdate } | { errors: ProfileFormErrors } {
  const errors: ProfileFormErrors = {};
  const next = normalized(form);
  const nameErrors = {
    first_name: nameFieldError(next.first_name, "first name", true),
    last_name: nameFieldError(next.last_name, "last name", false),
    preferred_name: nameFieldError(next.preferred_name, "preferred name", false),
  };
  for (const [field, message] of Object.entries(nameErrors)) {
    if (message) errors[field as keyof ProfileForm] = message;
  }

  for (const field of ["phone_mobile", "phone_home", "phone_work"] as const) {
    if (form[field].trim() && !next[field]) errors[field] = "Enter a valid phone number.";
  }

  Object.assign(
    errors,
    birthdayErrors({ month: form.birth_month.trim(), day: form.birth_day.trim(), year: form.birth_year.trim() }),
  );

  if (Object.keys(errors).length > 0) return { errors };
  const stored = normalized(profileForm(original));
  const update: ProfileUpdate = {};
  for (const [key, value] of Object.entries(next) as [keyof ProfileUpdate, unknown][]) {
    if (stored[key] !== value) (update as Record<string, unknown>)[key] = value;
  }
  return { update };
}
