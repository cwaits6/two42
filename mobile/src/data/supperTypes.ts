// Supper club rows as the app reads them, in the shapes the web's supper-club/load.ts builds.

import type { Notice } from "@/shared/emailOutcome";
import type { AddressFields } from "@/shared/hostingFields";
import type { SupperFormat } from "@/shared/supperFormat";
import type { ReplyStatus, RotationStatus } from "@/shared/supperLabels";

export const ROTATION_COLUMNS =
  "id, title, status, format, signup_closes_on, previous_rotation_id, bring_list_enabled";

export const PARTY_COLUMNS =
  "id, status, can_host, seats, preferred_rotation_date_id, kids_welcome, access_notes, pets";

export const ADDRESS_COLUMNS = "party_id, address_line1, address_line2, city, state, postal_code";

export interface RotationRow {
  id: string;
  title: string;
  status: RotationStatus;
  format: SupperFormat;
  /** The last day sign-ups are taken, "YYYY-MM-DD". */
  signup_closes_on: string;
  previous_rotation_id: string | null;
  bring_list_enabled: boolean;
}

export interface PartyRow {
  id: string;
  status: string;
  can_host: boolean;
  seats: number | null;
  preferred_rotation_date_id: string | null;
  kids_welcome: boolean | null;
  access_notes: string | null;
  pets: string | null;
}

export interface AddressRow {
  party_id: string;
  address_line1: string;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
}

export interface Person {
  id: string;
  name: string;
  firstName: string;
  familyId: string | null;
}

export interface SupperRow {
  id: string;
  table_id: string;
  rotation_date_id: string;
  starts_at: string;
  length_minutes: number;
  host_party_id: string | null;
  host_unavailable: boolean;
}

export interface RotationData {
  dates: { id: string; starts_at: string }[];
  parties: PartyRow[];
  members: { party_id: string; profile_id: string }[];
  addresses: AddressRow[];
  notes: { party_id: string; food_notes: string }[];
  unavailable: { party_id: string; rotation_date_id: string }[];
  seats: { table_id: string; party_id: string; left_at: string | null }[];
  suppers: SupperRow[];
  replies: { supper_id: string; profile_id: string; status: string }[];
  /** What each guest party brings, for the suppers the viewer may read. */
  contributions: { supper_id: string; party_id: string; item: string }[];
}

/** The viewer's own party in the rotation before, to sign up again from. */
export interface LastRotationSignUp {
  partnerId: string | null;
  canHost: boolean;
  seats: number | null;
  kidsWelcome: boolean;
  accessNotes: string;
  pets: string;
  address: AddressFields | null;
  foodNotes: string;
}

/** Everything the Supper club page shows, as row-level security gives it to the viewer. */
export interface SupperClubRead {
  canManage: boolean;
  /** What hosting a supper means, in the leader's words; null or blank shows nothing. */
  aboutHosting: string | null;
  /** The rotation the page is about; null when the group has none the viewer may read. */
  rotation: RotationRow | null;
  /** Null without a rotation, and for a draft. */
  data: RotationData | null;
  /** The group's members, read only while a form needs them to choose from. */
  groupPeople: Person[] | null;
  /** The people in the rotation's parties the viewer may read. */
  tablePeople: Person[];
  last: LastRotationSignUp | null;
  /** The household's directory address, to start a host's address from. */
  prefill: AddressFields;
  hasFeedLink: boolean;
}

export interface NextSupper {
  startsAt: string;
  rotationTitle: string;
  isHost: boolean;
  /** The host's first names; null while the supper has no host. */
  hostNames: string | null;
  address: string | null;
  reply: ReplyStatus | null;
  /** What the viewer's party brings, when the rotation's hosts say. */
  bringing: string | null;
}

export interface SupperSignUpInput {
  rotationId: string;
  groupId: string;
  format: SupperFormat;
  /** Set when changing a sign-up, and on a retry after the party was saved and its details were not. */
  partyId: string | null;
  partnerId: string | null;
  canHost: boolean;
  seats: string;
  address: AddressFields;
  preferredDateId: string | null;
  unavailable: string[];
  kidsWelcome: boolean;
  accessNotes: string;
  pets: string;
  foodNotes: string;
}

/** A refusal after the party was saved carries its id, so trying again saves only the details. */
export type SupperSignUpResult = { ok: true } | { ok: false; message: string; partyId: string | null };

export interface BringListSave {
  supper: { id: string; rotationId: string; groupId: string; tableId: string };
  items: { partyId: string; item: string }[];
  cleared: string[];
}

export type SupperMoved = { ok: true; notice: Notice } | { ok: false; message: string };

export type SupperFeedLink = { ok: true; url: string } | { ok: false; message: string };
