// The prayer request routes' wire contract, shared by the routes and the board.
// The table holds only sealed text and cannot check its length, so the limit
// lives here.

import { Constants, type Database } from "@/lib/supabase/database.types";

export const REQUEST_TEXT_MAX = 2000;

/** Who reads a request: the whole group, or only its poster and the group's prayer team. */
export type PrayerAudience = Database["public"]["Enums"]["prayer_audience"];

const PRAYER_AUDIENCES: readonly unknown[] = Constants.public.Enums.prayer_audience;
const isPrayerAudience = (value: unknown): value is PrayerAudience => PRAYER_AUDIENCES.includes(value);

export interface NewPrayerRequest {
  body: string;
  is_anonymous: boolean;
  /** Absent means the whole group. */
  share_with?: PrayerAudience;
}

export interface PostedPrayerRequest {
  id: string;
  created_at: string;
}

export type PrayerRequestEdit = Partial<Pick<NewPrayerRequest, "body" | "is_anonymous"> & { is_answered: boolean }>;

export interface PrayerRequestSaved {
  ok: true;
}

/** 1 to REQUEST_TEXT_MAX characters, counted as the person sees them. */
export function requestText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const length = [...value].length;
  return length >= 1 && length <= REQUEST_TEXT_MAX ? value : null;
}

type JsonObject = Record<string, unknown>;
const optionalBoolean = (value: unknown): value is boolean | undefined =>
  value === undefined || typeof value === "boolean";

/**
 * The POST body, or null when it is not a valid new request. A request for the
 * prayer team always carries its poster's name.
 */
export function parseNewRequest(input: JsonObject | null): Required<NewPrayerRequest> | null {
  const body = requestText(input?.body);
  if (!input || body === null || typeof input.is_anonymous !== "boolean") return null;
  const shareWith = input.share_with ?? "group";
  if (!isPrayerAudience(shareWith)) return null;
  if (shareWith === "prayer_team" && input.is_anonymous) return null;
  return { body, is_anonymous: input.is_anonymous, share_with: shareWith };
}

/** The PATCH body, or null when it is invalid or changes nothing. */
export function parseRequestEdit(input: JsonObject | null): PrayerRequestEdit | null {
  if (!input) return null;
  const { is_answered, is_anonymous } = input;
  const body = input.body === undefined ? undefined : requestText(input.body);
  if (body === null || !optionalBoolean(is_answered) || !optionalBoolean(is_anonymous)) return null;
  if (body === undefined && is_answered === undefined && is_anonymous === undefined) return null;
  return { body, is_answered, is_anonymous };
}
