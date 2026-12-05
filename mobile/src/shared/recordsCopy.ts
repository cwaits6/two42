// Copied from supabase/functions/_shared/records-copy.ts in the web app; keep the two in step.
// Holds only the field contract the app's lock rule reads.

/** The fields a church admin chooses a setting for, named as two42 names them. */
export const RECORDS_FIELDS = [
  "name",
  "suffix",
  "title",
  "gender",
  "phone_mobile",
  "phone_work",
  "birthday",
  "anniversary",
  "photo",
  "grade",
] as const;

export type RecordsField = (typeof RECORDS_FIELDS)[number];

/** Only identity fields can be locked; contact details, dates and the photo stay the member's to change. */
export const LOCKABLE_FIELDS: readonly RecordsField[] = ["name", "suffix", "title", "gender", "grade"];

export type FieldMode = "locked" | "member";

/** The preferred name follows the name's setting, is filled from the nick name and is never locked. */
export type ValueField = RecordsField | "preferred_name";

export const VALUE_STATES = ["records", "changed", "cleared"] as const;
export type ValueState = (typeof VALUE_STATES)[number];

type Cell = string | number | null;
export type Columns = Record<string, Cell>;

/** The two42 columns each field fills. */
export const FIELD_COLUMNS: Record<ValueField, readonly string[]> = {
  name: ["first_name", "last_name"],
  preferred_name: ["preferred_name"],
  suffix: ["suffix"],
  title: ["title"],
  gender: ["gender"],
  phone_mobile: ["phone_mobile"],
  phone_work: ["phone_work"],
  birthday: ["birth_month", "birth_day", "birth_year"],
  anniversary: ["anniversary_month", "anniversary_day", "anniversary_year"],
  photo: ["avatar_url"],
  grade: ["graduation_year"],
};

/** Which row each field lives on: the profile, the household, or the person's own household member row. */
export const FIELD_TABLE: Record<ValueField, "profile" | "household" | "grade"> = {
  name: "profile",
  preferred_name: "profile",
  suffix: "profile",
  title: "profile",
  gender: "profile",
  phone_mobile: "profile",
  phone_work: "profile",
  birthday: "profile",
  anniversary: "household",
  photo: "profile",
  grade: "grade",
};

export const blank = (value: Cell | undefined) => value === null || value === undefined || value === "";

export function isEmptyValue(value: Columns): boolean {
  return Object.values(value).every(blank);
}
