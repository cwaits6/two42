// The Supper club's rotation, tables and sign-ups as whoever manages it reads them, in the shapes the web's supper-club/load.ts builds.

import type { Notice } from "@/shared/emailOutcome";
import type { AddressFields } from "@/shared/hostingFields";
import type { SupperFormat } from "@/shared/supperShuffle";
import type { RotationStatus } from "@/shared/supperLabels";

import type { Person, RotationData } from "./supperTypes";

export const LEADER_ROTATION_COLUMNS =
  "id, title, status, format, starts_on, ends_on, length_months, repeat_kind, repeat_weeks, repeat_week_of_month, weekday, default_start_time, table_size_min, table_size_max, signup_closes_on, allow_back_to_back_hosting, bring_list_enabled, previous_rotation_id";

/** A rotation with every column its form and page show. */
export interface LeaderRotation {
  id: string;
  title: string;
  status: RotationStatus;
  format: SupperFormat;
  starts_on: string;
  ends_on: string;
  length_months: number | null;
  repeat_kind: string;
  repeat_weeks: number | null;
  repeat_week_of_month: number | null;
  weekday: number;
  default_start_time: string;
  table_size_min: number;
  table_size_max: number;
  signup_closes_on: string;
  allow_back_to_back_hosting: boolean;
  bring_list_enabled: boolean;
  previous_rotation_id: string | null;
}

export interface LeaderRotationData extends RotationData {
  tables: { id: string; rotation_date_id: string | null; position: number }[];
}

/** One rotation's page: `rotation` is null when the group has no such rotation, as after it was deleted. */
export interface SupperRotationRead {
  rotation: LeaderRotation | null;
  data: LeaderRotationData | null;
  /** The people in the rotation's parties, members without an account included. */
  partyPeople: Person[];
  /** The group's members who can sign in, the people a party can be made of. */
  groupPeople: Person[];
}

export interface SupperTablesRead extends SupperRotationRead {
  /** The saved draft's body as stored; parseDraft decides whether it is one. */
  draft: unknown;
  /** The two rotations before's tables, as each table's parties' people. */
  pastTables: string[][][];
}

export interface RotationFormRead {
  /** The rotation being edited, or the ended one a new rotation starts from; null for a new rotation. */
  rotation: LeaderRotation | null;
  /** The group's other rotation titles, which a generated title avoids. */
  takenTitles: string[];
}

/** The supper_rotations columns the form writes. */
export interface RotationColumns {
  title: string;
  format: SupperFormat;
  starts_on: string;
  ends_on: string;
  length_months: number | null;
  repeat_kind: string;
  repeat_weeks: number | null;
  repeat_week_of_month: number | null;
  weekday: number;
  default_start_time: string;
  table_size_min: number;
  table_size_max: number;
  signup_closes_on: string;
  allow_back_to_back_hosting: boolean;
  bring_list_enabled: boolean;
}

export type RotationAdded =
  | { ok: true; rotationId: string; datesAdded: boolean }
  | { ok: false; message: string };

/** A write the web app made and emailed about. */
export type SupperEmailed =
  | { ok: true; notice: Notice }
  /** `reload` when the tables changed since the leader confirmed them: show the draft as it is now. */
  | { ok: false; message: string; reload?: true };

export interface HostingDetails {
  party: { id: string; names: string };
  rotationId: string;
  groupId: string;
  seats: string;
  address: AddressFields;
}
