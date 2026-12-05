// The web's LabelField and ProfileRecords from lib/integrations/records/labels.ts, built from the
// checked copies of the field contract.
import type { Columns, FieldMode, RecordsField, ValueField, ValueState } from "@/shared/recordsCopy";
import type { HouseholdField } from "@/shared/recordsHouseholds";

export type LabelField = ValueField | HouseholdField;

export interface ProfileRecords {
  settings: Partial<Record<RecordsField | HouseholdField, FieldMode>>;
  values: Partial<Record<LabelField, { state: ValueState; churchValue: Columns }>>;
  /** The church filled something in and the person hasn't said they've seen it. */
  noticeDue: boolean;
}
