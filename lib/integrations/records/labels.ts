// What the profile form shows for a detail that came from the church's
// records. Members never see the product's name, only "your church".
import {
  type Columns,
  FIELD_TABLE,
  type FieldMode,
  type RecordsField,
  type ValueField,
  type ValueState,
} from "@/supabase/functions/_shared/records-copy";
import type { HouseholdField } from "@/supabase/functions/_shared/records-households";
import { HOUSEHOLD_TAB } from "@/lib/profileTabs";

/** A detail that can come from the records: a person's own, or their household's address and home phone. */
export type LabelField = ValueField | HouseholdField;

export interface ProfileRecords {
  settings: Partial<Record<RecordsField | HouseholdField, FieldMode>>;
  values: Partial<Record<LabelField, { state: ValueState; churchValue: Columns }>>;
  /** The church filled something in and the person hasn't said they've seen it. */
  noticeDue: boolean;
}

export type RecordsLabel =
  | { kind: "locked" }
  | { kind: "records" }
  | { kind: "changed"; churchValue: Columns | null };

const blank = (value: unknown) => value === null || value === undefined || value === "";

/** The label for a field, or null when the value isn't from the church's records. */
export function recordsLabel(records: ProfileRecords | null | undefined, field: LabelField): RecordsLabel | null {
  const value = records?.values[field];
  if (!value) return null;
  if (field !== "preferred_name" && records?.settings[field] === "locked") return { kind: "locked" };
  if (value.state === "records") return { kind: "records" };
  // A change or clear with no church value behind it (never supplied, or forgotten by a field turned off or by live mode) is just the member's.
  if (Object.values(value.churchValue).every(blank)) return null;
  const church = Object.fromEntries(Object.entries(value.churchValue).filter(([key]) => key !== "photo"));
  return { kind: "changed", churchValue: Object.values(church).some((v) => !blank(v)) ? church : null };
}

export function isLocked(records: ProfileRecords | null | undefined, field: ValueField): boolean {
  return recordsLabel(records, field)?.kind === "locked";
}

/** What the church admin's settings and the member's notice call each detail. */
export const FIELD_LABELS: Record<LabelField, string> = {
  name: "Name",
  preferred_name: "Preferred name",
  title: "Title",
  suffix: "Suffix",
  phone_mobile: "Mobile phone",
  phone_work: "Work phone",
  birthday: "Birthday",
  gender: "Gender",
  photo: "Photo",
  anniversary: "Anniversary",
  grade: "A child's grade",
  address: "Address",
  phone_home: "Home phone",
};

/**
 * The form anchor for each detail the one-time notice may name. A household
 * detail's anchor is on the Household tab. A linked person's grade is on no
 * form a member can edit, so it has no anchor.
 */
export const NOTICE_FIELDS: Record<LabelField, { anchor: string } | null> = {
  name: { anchor: "#first_name" },
  preferred_name: { anchor: "#preferred_name" },
  title: { anchor: "#title" },
  suffix: { anchor: "#suffix" },
  phone_mobile: { anchor: "#phone_mobile" },
  phone_work: { anchor: "#phone_work" },
  birthday: { anchor: "#birth_month" },
  gender: { anchor: "#gender-label" },
  photo: { anchor: "#profile-photo" },
  anniversary: { anchor: "#anniversary_month" },
  grade: null,
  address: { anchor: "#address_line1" },
  phone_home: { anchor: "#phone_home" },
};

/** Whether a detail is the household's, kept on the Household tab, rather than a person's own. */
export function onHousehold(field: LabelField): boolean {
  return !(field in FIELD_TABLE) || FIELD_TABLE[field as ValueField] === "household";
}

/**
 * The filled details the member may change, for the one-time notice. A
 * household detail's source is the household's, so it is read from the
 * household's records, and named only to a member who may edit the household.
 */
export function changeableFilled(
  records: ProfileRecords | null | undefined,
  household?: { records: ProfileRecords | null; canEdit: boolean },
): { field: LabelField; label: string; href: string }[] {
  return (Object.entries(NOTICE_FIELDS) as [LabelField, (typeof NOTICE_FIELDS)[LabelField]][]).flatMap(
    ([field, link]) => {
      if (!link) return [];
      const isHousehold = onHousehold(field);
      const source = isHousehold ? (household?.canEdit ? household.records : null) : records;
      if (recordsLabel(source, field)?.kind !== "records") return [];
      const href = isHousehold ? `?tab=${HOUSEHOLD_TAB}${link.anchor}` : link.anchor;
      return [{ field, label: FIELD_LABELS[field], href }];
    },
  );
}
