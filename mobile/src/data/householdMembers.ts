import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { birthdayColumns } from "@/shared/birthday";

import { ReadError, type WriteResult } from "./backend";
import { callWeb, field, text } from "./householdWrites";
import { PROFILE_COLUMNS } from "./profileColumns";
import type { FamilyMemberRelationship, NewHouseholdPerson, OwnProfile, ProfileUpdate, Viewer } from "./types";

const ROUTE = "/household/member";

/** Someone listed in the household without an account, as the edit form reads them. */
export interface HouseholdPersonRow {
  id: string;
  first_name: string;
  last_name: string | null;
  preferred_name: string | null;
  relationship: FamilyMemberRelationship;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  graduation_year: number | null;
  is_class_member: boolean;
  claimed_profile_id: string | null;
  /** A church admin invited them, so they are an adult even when listed as Child. */
  listed_as_adult: boolean;
  avatar_url: string | null;
}

const PERSON_COLUMNS =
  "id, first_name, last_name, preferred_name, relationship, birth_month, birth_day, birth_year, graduation_year, is_class_member, claimed_profile_id, listed_as_adult, avatar_url";

/**
 * Another member of the household, for its primary or spouse to edit. Their
 * address is never read: nobody in a household reads another person's.
 */
export async function readHouseholdMemberProfile(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
  memberId: string,
): Promise<OwnProfile | null> {
  const { data, error } = await client
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("family_id", householdId)
    .eq("id", memberId)
    .maybeSingle();
  if (error) throw new ReadError(logError("Household member read failed", error, { route: ROUTE, step: "profiles" }), error);
  return (data as unknown as OwnProfile | null) ?? null;
}

/** Row-level security admits the household's primary and spouse; a refused update matches no rows and reports no error. */
async function updateMember(
  client: SupabaseClient,
  viewer: Viewer,
  memberId: string,
  update: Record<string, unknown>,
  message: string,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("profiles")
    .update(update)
    .eq("org_id", viewer.orgId)
    .eq("id", memberId)
    .select("id");
  if (!error && data && data.length > 0) return { ok: true };
  logError("Household member save failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "profiles" });
  return { ok: false, message };
}

export const saveHouseholdMemberProfile = (client: SupabaseClient, viewer: Viewer, memberId: string, update: ProfileUpdate) =>
  updateMember(client, viewer, memberId, update, "Couldn't save the profile. Try again.");

export const setMemberRelationship = (
  client: SupabaseClient,
  viewer: Viewer,
  memberId: string,
  relationship: FamilyMemberRelationship,
) => updateMember(client, viewer, memberId, { relationship }, "Couldn't change the relationship. Try again.");

/**
 * Blanks the birthday on the household record a profile claimed, which keeps
 * its own copy of the date. Writing no row is not a failure: most people
 * claimed none, and the policy filters out anyone but that household's primary
 * and spouse. So the record is read back, and `kept` says a date is still on it.
 */
export async function clearClaimedBirthday(
  client: SupabaseClient,
  viewer: Viewer,
  profileId: string,
): Promise<{ ok: true; kept: boolean } | { ok: false }> {
  const { error } = await client
    .from("family_members")
    .update(birthdayColumns({ month: "", day: "", year: "" }))
    .eq("org_id", viewer.orgId)
    .eq("claimed_profile_id", profileId);
  const read = error
    ? null
    : await client
        .from("family_members")
        .select("id")
        .eq("org_id", viewer.orgId)
        .eq("claimed_profile_id", profileId)
        .not("birth_month", "is", null)
        .limit(1);
  const failure = error ?? read?.error;
  if (failure) {
    logError("Claimed birthday clear failed", failure, { route: ROUTE, step: "family_members" });
    return { ok: false };
  }
  return { ok: true, kept: (read?.data ?? []).length > 0 };
}

/** Whether someone listed without an account has an invite still open, which changing them to Child deletes. */
export async function hasOpenInvite(client: SupabaseClient, viewer: Viewer, personId: string): Promise<boolean> {
  const { data, error } = await client
    .from("family_invites")
    .select("id")
    .eq("org_id", viewer.orgId)
    .eq("family_member_id", personId)
    .is("accepted_at", null)
    .limit(1);
  if (error) throw new ReadError(logError("Household invite read failed", error, { route: ROUTE, step: "family_invites" }), error);
  return (data ?? []).length > 0;
}

export async function readHouseholdPersonForEdit(
  client: SupabaseClient,
  viewer: Viewer,
  householdId: string,
  personId: string,
): Promise<HouseholdPersonRow | null> {
  const { data, error } = await client
    .from("family_members")
    .select(PERSON_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("family_id", householdId)
    .eq("id", personId)
    .is("claimed_profile_id", null)
    .maybeSingle();
  if (error) throw new ReadError(logError("Household person read failed", error, { route: ROUTE, step: "family_members" }), error);
  return (data as unknown as HouseholdPersonRow | null) ?? null;
}

const firstFieldError = (body: unknown): string | null => {
  const errors = field(body, "fieldErrors");
  if (!errors || typeof errors !== "object") return null;
  return text(Object.values(errors as Record<string, unknown>).find((message) => typeof message === "string"));
};

/**
 * Saves someone listed without an account through the web app's route, which
 * checks the names again and holds the rule that only the household's primary
 * and spouse edit them.
 */
export async function saveHouseholdPerson(
  client: SupabaseClient,
  personId: string,
  person: NewHouseholdPerson,
): Promise<WriteResult> {
  const failed = `Couldn't save ${person.first_name}. Try again.`;
  try {
    const answer = await callWeb(client, `/api/household/members/${encodeURIComponent(personId)}`, {
      method: "PATCH",
      body: JSON.stringify(person),
    });
    if (answer === "signedOut" || answer.status === 401) {
      return { ok: false, message: `Couldn't save ${person.first_name}. Sign in again, then try again.` };
    }
    if (answer.status === 200 && field(field(answer.body, "data"), "id") === personId) return { ok: true };
    logError("Household person save refused", { status: answer.status }, { route: ROUTE, step: "household_members" });
    if (answer.status === 400) return { ok: false, message: firstFieldError(answer.body) ?? failed };
    if (answer.status === 403) return { ok: false, message: `Couldn't save ${person.first_name}. You don't have permission to do that.` };
    if (answer.status === 404) return { ok: false, message: "They're no longer in your household." };
    if (answer.status === 409) return { ok: false, message: "Your household changed. Go back and open it again." };
  } catch (error) {
    logError("Household person save failed", error, { route: ROUTE, step: "household_members" });
  }
  return { ok: false, message: failed };
}
