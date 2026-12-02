// The church-records shapes the copied labels read, narrowed to what the app
// reads. Field names follow supabase/functions/_shared/records-copy.ts and
// records-households.ts in the web app.

/** A person's detail that can come from the church's records. */
export type ValueField =
  | "name"
  | "preferred_name"
  | "suffix"
  | "title"
  | "gender"
  | "phone_mobile"
  | "phone_work"
  | "birthday"
  | "anniversary"
  | "photo"
  | "grade";

/** A household's own detail that can come from the records. */
export type HouseholdField = "address" | "phone_home";

export type LabelField = ValueField | HouseholdField;

export type FieldMode = "locked" | "member";

export type ValueState = "records" | "changed" | "cleared";

export type Columns = Record<string, string | number | null>;

export interface ProfileRecords {
  settings: Partial<Record<Exclude<ValueField, "preferred_name"> | HouseholdField, FieldMode>>;
  values: Partial<Record<LabelField, { state: ValueState; churchValue: Columns }>>;
}
