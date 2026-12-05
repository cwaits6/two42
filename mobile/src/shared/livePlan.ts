// Copied from lib/integrations/records/livePlan.ts in the web app; keep the two in step.
// Holds only the answer the directory reads; the plan behind it stays on the server.
import { ADDRESS_COLUMNS } from "@/shared/recordsHouseholds";

/** "shown": the records' value. "empty": the records have none. "hidden": the viewer hid it and may show it again. */
export type LiveSlot<T> =
  | { state: "shown"; value: T }
  | { state: "empty" }
  | { state: "unavailable" }
  | { state: "hidden" };

export interface LiveDate {
  month: number;
  day: number;
}

export interface LiveAnniversary extends LiveDate {
  year: number | null;
}

type AddressColumns = Record<(typeof ADDRESS_COLUMNS)[number], string | null>;

export type LiveAddress = AddressColumns & { address_line1: string };

export interface LivePersonSlots {
  birthday?: LiveSlot<LiveDate>;
}

export interface LiveHouseholdSlots {
  address?: LiveSlot<LiveAddress>;
  anniversary?: LiveSlot<LiveAnniversary>;
}

export interface LiveChildSlots {
  birthday?: LiveSlot<LiveDate>;
  grade?: LiveSlot<number>;
}

export interface LiveDirectoryOn {
  mode: "live";
  /** Nothing could be read, from the records or from two42, so no detail is known to be live or not; every slot is then empty. */
  unavailable: boolean;
  /** By profile id. */
  people: Record<string, LivePersonSlots>;
  /** By household id. */
  households: Record<string, LiveHouseholdSlots>;
  /** By household member id, for children added from the records' suggestions. */
  children: Record<string, LiveChildSlots>;
  /** Whose details the viewer may hide: their own birthday, and their household's when they are its primary or spouse. */
  canHide: { person: string | null; household: string | null };
}

/** "off": the church shows nothing live, and the directory is exactly as without church records. */
export type LiveDirectory = { mode: "off" } | LiveDirectoryOn;

/** A church that shows details live, when nothing about them could be read. */
export const LIVE_UNAVAILABLE: LiveDirectoryOn = {
  mode: "live",
  unavailable: true,
  people: {},
  households: {},
  children: {},
  canHide: { person: null, household: null },
};

/** The live details a member may hide from the directory; records_live_hide() accepts these. */
export const HIDEABLE_FIELDS = ["birthday", "anniversary", "address"] as const;
export type HideableField = (typeof HIDEABLE_FIELDS)[number];
