import type { Gender, OwnHousehold, OwnProfile, ProfileUpdate } from "@/data/types";
import { birthdayColumns, birthdayErrors } from "@/shared/birthday";
import {
  memberSinceErrors,
  memberSinceParts,
  memberSinceValue,
  sameMemberSince,
  type MemberSince,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/shared/memberSince";
import { nameAffixError, nameFieldError } from "@/shared/nameField";
import { FIELD_COLUMNS, FIELD_TABLE, LOCKABLE_FIELDS, type RecordsField } from "@/shared/recordsCopy";
import { isLocked } from "@/shared/recordsLabels";
import type { ProfileRecords } from "@/shared/recordsTypes";
import {
  normalizePhone,
  normalizePostalCode,
  normalizeState,
  titleCaseCity,
  titleCaseName,
  titleCaseStreet,
  trimText,
} from "@/shared/sanitize";

/** The edit form's fields, all as typed. */
export type ProfileForm = {
  first_name: string;
  last_name: string;
  preferred_name: string;
  title: string;
  suffix: string;
  gender: Gender | null;
  phone_mobile: string;
  phone_home: string;
  phone_work: string;
  /** Off means the member lives at the household's address and keeps none of their own. */
  different_address: boolean;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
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

type HouseholdAddress = Pick<OwnHousehold, "address_line1" | "city"> | null;

/** Only a household with an address offers the member its address in place of their own. */
export function householdHasAddress(household: HouseholdAddress): boolean {
  return !!(household?.address_line1 || household?.city);
}

/** The lockable details stored on the profile itself, which this form edits. */
const PROFILE_LOCKABLE = LOCKABLE_FIELDS.filter((field) => FIELD_TABLE[field] === "profile");

/** The details the church's records lock, which the form shows as text and never saves. */
export type ProfileLocks = Partial<Record<RecordsField, boolean>>;

/** The errors left once a detail's columns hold its church value again, which the records already accepted. */
export function withoutErrorsFor(errors: ProfileFormErrors, columns: readonly string[]): ProfileFormErrors {
  return Object.fromEntries(Object.entries(errors).filter(([column]) => !columns.includes(column)));
}

export function profileLocks(records: ProfileRecords | null): ProfileLocks {
  return Object.fromEntries(PROFILE_LOCKABLE.map((field) => [field, isLocked(records, field)]));
}

export function profileForm(profile: OwnProfile, household: HouseholdAddress): ProfileForm {
  return {
    first_name: text(profile.first_name),
    last_name: text(profile.last_name),
    preferred_name: text(profile.preferred_name),
    title: text(profile.title),
    suffix: text(profile.suffix),
    gender: profile.gender,
    phone_mobile: text(profile.phone_mobile),
    phone_home: text(profile.phone_home),
    phone_work: text(profile.phone_work),
    different_address:
      !householdHasAddress(household) ||
      !!(profile.address_line1 || profile.address_line2 || profile.city || profile.state || profile.postal_code),
    address_line1: text(profile.address_line1),
    address_line2: text(profile.address_line2),
    city: text(profile.city),
    state: text(profile.state),
    postal_code: text(profile.postal_code),
    birth_month: text(profile.birth_month),
    birth_day: text(profile.birth_day),
    birth_year: text(profile.birth_year),
    occupation: text(profile.occupation),
    employer: text(profile.employer),
    hide_email: profile.hide_email,
    is_unlisted: profile.is_unlisted,
  };
}

const ADDRESS_COLUMNS = ["address_line1", "address_line2", "city", "state", "postal_code"] as const;

function normalized(form: ProfileForm, ownAddress: boolean): ProfileUpdate {
  const birthday = { month: form.birth_month.trim(), day: form.birth_day.trim(), year: form.birth_year.trim() };
  return {
    first_name: titleCaseName(form.first_name),
    last_name: titleCaseName(form.last_name),
    preferred_name: titleCaseName(form.preferred_name),
    // Not title-cased: that would turn "MD" into "Md".
    title: trimText(form.title),
    suffix: trimText(form.suffix),
    gender: form.gender,
    phone_mobile: normalizePhone(form.phone_mobile.trim()),
    phone_home: normalizePhone(form.phone_home.trim()),
    phone_work: normalizePhone(form.phone_work.trim()),
    address_line1: ownAddress ? titleCaseStreet(form.address_line1) : null,
    address_line2: ownAddress ? titleCaseStreet(form.address_line2) : null,
    city: ownAddress ? titleCaseCity(form.city) : null,
    state: ownAddress ? normalizeState(form.state) : null,
    postal_code: ownAddress ? normalizePostalCode(form.postal_code) : null,
    ...birthdayColumns(birthday),
    occupation: trimText(form.occupation),
    employer: trimText(form.employer),
    hide_email: form.hide_email,
    is_unlisted: form.is_unlisted,
  };
}

/**
 * The columns that changed, or what is wrong by field. Names are title-cased,
 * phones stored as E.164 and an address the household's when it isn't marked
 * different, the same way the web profile form saves them.
 * Each field is compared with the stored value normalized the same way, so a
 * save never rewrites a field the church's records sync owns unless the
 * member changed it. A locked detail is neither checked nor sent: the
 * database would keep the church's value and the save would still succeed.
 */
export function profileUpdate(
  form: ProfileForm,
  original: OwnProfile,
  household: HouseholdAddress,
  locks: ProfileLocks,
): { update: ProfileUpdate } | { errors: ProfileFormErrors } {
  const errors: ProfileFormErrors = {};
  const ownAddress = !householdHasAddress(household) || form.different_address;
  const next = normalized(form, ownAddress);
  const nameErrors = {
    first_name: locks.name ? undefined : nameFieldError(next.first_name, "first name", true),
    last_name: locks.name ? undefined : nameFieldError(next.last_name, "last name", false),
    preferred_name: nameFieldError(next.preferred_name, "preferred name", false),
  };
  const affixErrors = {
    title: locks.title ? undefined : nameAffixError(next.title ?? null, "title"),
    suffix: locks.suffix ? undefined : nameAffixError(next.suffix ?? null, "suffix"),
  };
  for (const [field, message] of Object.entries({ ...nameErrors, ...affixErrors })) {
    if (message) errors[field as keyof ProfileForm] = message;
  }

  for (const field of ["phone_mobile", "phone_home", "phone_work"] as const) {
    if (form[field].trim() && !next[field]) errors[field] = "Enter a valid phone number.";
  }

  Object.assign(
    errors,
    birthdayErrors({ month: form.birth_month.trim(), day: form.birth_day.trim(), year: form.birth_year.trim() }),
  );

  if (ownAddress && form.state.trim() && !next.state) errors.state = "Enter a 2-letter state, like TX.";
  if (ownAddress && form.postal_code.trim() && !next.postal_code) {
    errors.postal_code = "Enter a 5-digit ZIP code, or ZIP+4.";
  }

  if (Object.keys(errors).length > 0) return { errors };
  const before = profileForm(original, household);
  const stored = normalized(before, !householdHasAddress(household) || before.different_address);
  const update: ProfileUpdate = {};
  const locked = new Set<string>(PROFILE_LOCKABLE.filter((field) => locks[field]).flatMap((field) => FIELD_COLUMNS[field]));
  for (const [key, value] of Object.entries(next) as [keyof ProfileUpdate, unknown][]) {
    if (stored[key] !== value && !locked.has(key)) (update as Record<string, unknown>)[key] = value;
  }
  // A stored value the normalizers can't read also normalizes to null, so it would pass for already cleared.
  if (!ownAddress) {
    for (const key of ADDRESS_COLUMNS) {
      if (original[key] !== null && !locked.has(key)) update[key] = null;
    }
  }
  return { update };
}

/** The member's own Member since for the edit form: their groups, the saved dates by group id, and the church's day. */
export type OwnMemberSince = {
  groups: readonly { groupId: string; name: string }[];
  saved: Record<string, MemberSince | null>;
  today: string;
};

export function memberSinceDraft(own: OwnMemberSince): Record<string, MemberSinceParts> {
  return Object.fromEntries(own.groups.map((g) => [g.groupId, memberSinceParts(own.saved[g.groupId] ?? null)]));
}

/** The dates that differ from what is saved, one per group, or what is wrong by group. */
export function memberSinceChanges(
  groups: readonly { groupId: string }[],
  draft: Record<string, MemberSinceParts>,
  saved: Record<string, MemberSince | null>,
  today: string,
): { changes: { groupId: string; date: MemberSince | null }[] } | { errors: Record<string, MemberSinceErrors> } {
  const errors: Record<string, MemberSinceErrors> = {};
  const changes: { groupId: string; date: MemberSince | null }[] = [];
  for (const { groupId } of groups) {
    const parts = draft[groupId];
    if (!parts) continue;
    const found = memberSinceErrors(parts, today);
    if (Object.keys(found).length > 0) {
      errors[groupId] = found;
      continue;
    }
    const date = memberSinceValue(parts);
    if (!sameMemberSince(saved[groupId] ?? null, date)) changes.push({ groupId, date });
  }
  return Object.keys(errors).length > 0 ? { errors } : { changes };
}
