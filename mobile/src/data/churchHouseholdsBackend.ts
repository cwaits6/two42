import type { HouseholdFormState, validateHousehold } from "@/shared/householdForm";
import type { NameParts } from "@/shared/names";

import type { WriteResult } from "./backend";
import type { FamilyMemberRelationship, Viewer } from "./types";

/** Someone with an account whose profile names the household. */
export type HouseholdAccount = NameParts & { id: string };

export type ChurchHousehold = {
  id: string;
  family_name: string;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  phone_home: string | null;
  phone_profile_id: string | null;
  anniversary_month: number | null;
  anniversary_day: number | null;
  anniversary_year: number | null;
  /** The stored value of the household's photo. */
  photo_url: string | null;
  members: HouseholdAccount[];
};

/** Someone listed in a household without an account of their own. */
export type ListedPerson = {
  id: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  relationship: FamilyMemberRelationship;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  claimed_profile_id: string | null;
  /** A church admin invited them, so they are an adult even when listed as Child. */
  listed_as_adult: boolean;
  /** Tied to a member without an account, whom the household already counts as a member. */
  isMemberWithoutAccount?: boolean;
};

export type ChurchHouseholdDetail = { household: ChurchHousehold; people: ListedPerson[] };

/** The household columns the web's household form writes, checked by its own rules. */
export type HouseholdPayload = ReturnType<typeof validateHousehold>["payload"];
export type { HouseholdFormState };

export type HouseholdSaved = { ok: true; id: string } | { ok: false; message: string };

/** What the web's Add someone form sends for a person listed without an account. */
export type ListedPersonInput = {
  first_name: string;
  last_name: string | null;
  relationship: Exclude<FamilyMemberRelationship, "primary">;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
};

/** `field` names the form field the web route refused. */
export type ListedPersonSaved = { ok: true } | { ok: false; message: string; field?: "first_name" | "last_name" };

/** `stored` is the value the household now holds: the same as before when a photo is replaced. */
export type HouseholdPhotoSaved = { ok: true; stored: string } | Extract<WriteResult, { ok: false }>;

/** Church admin's Households: the web's Households page, read and written as the signed-in church admin. */
export type ChurchHouseholdsBackend = {
  adminHouseholds(viewer: Viewer): Promise<ChurchHousehold[]>;
  /** Null when the church has no such household. */
  adminHousehold(viewer: Viewer, householdId: string): Promise<ChurchHouseholdDetail | null>;
  /** Adds a household when `householdId` is null. */
  saveAdminHousehold(viewer: Viewer, householdId: string | null, payload: HouseholdPayload): Promise<HouseholdSaved>;
  deleteAdminHousehold(viewer: Viewer, householdId: string): Promise<WriteResult>;
  /** Stores a JPEG as the household's photo, in place of any it has. */
  uploadHouseholdPhoto(householdId: string, jpeg: ArrayBuffer): Promise<HouseholdPhotoSaved>;
  removeHouseholdPhoto(householdId: string): Promise<WriteResult>;
  addListedPerson(householdId: string, person: ListedPersonInput): Promise<ListedPersonSaved>;
  saveListedPerson(personId: string, person: ListedPersonInput): Promise<ListedPersonSaved>;
  removeListedPerson(person: Pick<ListedPerson, "id" | "first_name">): Promise<WriteResult>;
};
