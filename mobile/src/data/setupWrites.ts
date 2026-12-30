import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import type { FamilySide, FoundHousehold } from "@/shared/familyLinks";
import type { JoinRelationship } from "@/shared/household";

import { callWeb, type WebAnswer } from "./householdWrites";
import type { FamilyMemberRelationship, Gender, Viewer } from "./types";

const ROUTE = "/profile/setup";

/** A household the web app's search offers the member to join. */
export type HouseholdMatch = FoundHousehold;

export type HouseholdSearch = { ok: true; matches: HouseholdMatch[] } | { ok: false; message: string };

export type HouseholdAdded = { ok: true; id: string } | { ok: false; message: string };

/** Someone the member lists in their household during setup, checked and ready to store. */
export type SetupPerson = {
  /** A UUID made when the person is listed. The database stores each key once per household. */
  key: string;
  first_name: string;
  last_name: string | null;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  relationship: Exclude<FamilyMemberRelationship, "primary">;
};

/** The profile columns setup saves. A detail the church's records lock is left out. */
export type SetupProfile = {
  first_name?: string;
  last_name?: string;
  preferred_name: string | null;
  birth_month: number | null;
  birth_day: number | null;
  birth_year: number | null;
  phone_mobile: string | null;
  phone_home: string | null;
  phone_work: string | null;
  hide_email: boolean;
  gender?: Gender | null;
  family_id: string;
  /** Sent only for a household the member joined in this setup. */
  relationship?: JoinRelationship;
  occupation: string | null;
  employer: string | null;
};

export type SetupSave = {
  profile: SetupProfile;
  /** The save takes away a birthday the profile had, so the household record the profile claimed loses its copy too. */
  removesBirthday: boolean;
  /** Set when a spouse is added and a month given. */
  anniversary: { anniversary_month: number | null; anniversary_day: number | null; anniversary_year: number | null } | null;
  /** The people not stored by an earlier attempt. */
  people: SetupPerson[];
  /** The people chosen as a parent or a child, asked once setup is finished. */
  family?: SetupFamily;
};

/** `lastName` is the one the households were found by, which the server checks each person against. */
export type SetupFamily = { lastName: string; asks: { personId: string; is: FamilySide }[] };

/**
 * `birthdayKept` says the household record still lists a birthday the member removed.
 * `familyFailed` says a family request couldn't be sent; setup is finished all the same.
 * `profileSaved` on a failure says the profile was stored before it, the household and relationship with it.
 * It is null when the attempt stopped before sending the profile, so an earlier attempt's answer still holds.
 * `peopleSaved` on a failure says the people were stored before it, so a retry need not send them again.
 * Sending them again is safe all the same: a person whose key is already stored is skipped.
 */
export type SetupFinished =
  | { ok: true; birthdayKept: boolean; familyFailed: boolean }
  | { ok: false; message: string; profileSaved: boolean | null; peopleSaved: boolean };

const SEARCH_FAILED = "Couldn't search for your household. Try again.";
const SEARCH_SIGNED_OUT = "Couldn't search for your household. Sign in again, then try again.";
const SEARCH_OFFLINE = "Couldn't search for your household. Check your connection and try again.";

const field = (value: unknown, key: string): unknown =>
  value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;

function householdMatch(row: unknown): HouseholdMatch | null {
  const id = field(row, "id");
  const name = field(row, "family_name");
  const members = field(row, "members");
  if (typeof id !== "string" || typeof name !== "string") return null;
  return {
    id,
    family_name: name,
    members: (Array.isArray(members) ? members : []).flatMap((member) => {
      const memberName = field(member, "name");
      const relationship = field(member, "relationship");
      const memberId = field(member, "id");
      return typeof memberName === "string"
        ? [
            {
              id: typeof memberId === "string" ? memberId : "",
              name: memberName,
              relationship: typeof relationship === "string" ? relationship : "other",
              can_link: typeof memberId === "string" && field(member, "can_link") === true,
              in_family: field(member, "in_family") === true,
            },
          ]
        : [];
    }),
  };
}

/**
 * Households found by the member's last name, searched through the web app,
 * which holds the rule for which households are offered and how their people are named.
 */
export async function findHouseholds(client: SupabaseClient, lastName: string): Promise<HouseholdSearch> {
  let answer: WebAnswer;
  try {
    answer = await callWeb(client, "/api/profile/resolve-family", {
      method: "POST",
      body: JSON.stringify({ last_name: lastName }),
    });
  } catch (error) {
    logError("Household search failed", error, { route: ROUTE, step: "resolve_family" });
    return { ok: false, message: SEARCH_OFFLINE };
  }
  if (answer === "signedOut" || answer.status === 401) return { ok: false, message: SEARCH_SIGNED_OUT };
  const matches = field(answer.body, "matches");
  if (answer.status === 200 && Array.isArray(matches)) {
    return { ok: true, matches: matches.flatMap((row) => householdMatch(row) ?? []) };
  }
  logError("Household search refused", { status: answer.status }, { route: ROUTE, step: "resolve_family" });
  return { ok: false, message: SEARCH_FAILED };
}

/** Adds a household and puts the member in it, so it is never left empty. */
export async function addOwnHousehold(client: SupabaseClient, familyName: string): Promise<HouseholdAdded> {
  const { data, error } = await client.rpc("create_own_household", { _family_name: familyName });
  if (!error && typeof data === "string" && data) return { ok: true, id: data };
  logError("Household add failed", error ?? { code: "no_id" }, { route: ROUTE, step: "create_own_household" });
  return { ok: false, message: "Couldn't add the household. Try again." };
}

const FINISH_FAILED = "Couldn't finish setting up your profile. Try again.";

const NO_BIRTHDAY = { birth_month: null, birth_day: null, birth_year: null };

/**
 * Whether a profile save that failed may have stored the join anyway: its
 * answer can be lost after the write. Unless the server says the household
 * isn't on the profile, the join counts as stored.
 */
export async function joinMayBeStored(client: SupabaseClient, viewer: Viewer, householdId: string): Promise<boolean> {
  const { data, error } = await client.from("profiles").select("family_id").eq("id", viewer.userId).maybeSingle();
  return error || !data ? true : data.family_id === householdId;
}

/**
 * Saves setup in the web wizard's order: the claimed household record's
 * birthday, the profile, the anniversary, the listed people, and only then
 * the flag that ends setup, so a failure part-way leaves the member in setup.
 * Family requests go after it, and none of them can hold setup back.
 */
export async function finishSetup(client: SupabaseClient, viewer: Viewer, save: SetupSave): Promise<SetupFinished> {
  let profileSaved: boolean | null = null;
  let peopleSaved = false;
  const failed = (step: string, error: unknown): SetupFinished => {
    logError("Profile setup failed", error ?? { code: "no_rows" }, { route: ROUTE, step });
    return { ok: false, message: FINISH_FAILED, profileSaved, peopleSaved };
  };

  let birthdayKept = false;
  if (save.removesBirthday) {
    // Run before the profile write: a failure here leaves the profile's date in place for a retry.
    const { error } = await client
      .from("family_members")
      .update(NO_BIRTHDAY)
      .eq("org_id", viewer.orgId)
      .eq("claimed_profile_id", viewer.userId);
    if (error) return failed("claimed_birthday", error);
    // Writing no row isn't an error, so the record is read back to see whether the date is still on it.
    const { data, error: readError } = await client
      .from("family_members")
      .select("id")
      .eq("org_id", viewer.orgId)
      .eq("claimed_profile_id", viewer.userId)
      .not("birth_month", "is", null)
      .limit(1);
    if (readError) return failed("claimed_birthday_read", readError);
    birthdayKept = (data ?? []).length > 0;
  }

  const { data: saved, error: profileError } = await client
    .from("profiles")
    .update(save.profile)
    .eq("id", viewer.userId)
    .select("id");
  // A refused update matches no rows and reports no error.
  if (profileError || !saved || saved.length === 0) {
    // Only a join is held on the Household step, so only a join needs the read.
    profileSaved = save.profile.relationship ? await joinMayBeStored(client, viewer, save.profile.family_id) : false;
    return failed("profiles", profileError);
  }
  profileSaved = true;

  if (save.anniversary) {
    const { data: unit, error } = await client
      .from("family_units")
      .update(save.anniversary)
      .eq("org_id", viewer.orgId)
      .eq("id", save.profile.family_id)
      .select("id");
    if (error || !unit || unit.length === 0) return failed("family_units", error);
  }

  if (save.people.length > 0) {
    // The response can be lost after the rows are stored, and the retry sends the same people.
    const { error } = await client.from("family_members").upsert(
      save.people.map((person) => ({
        family_id: save.profile.family_id,
        first_name: person.first_name,
        last_name: person.last_name,
        birth_month: person.birth_month,
        birth_day: person.birth_day,
        birth_year: person.birth_year,
        relationship: person.relationship,
        is_class_member: false,
        setup_key: person.key,
      })),
      { onConflict: "org_id,family_id,setup_key", ignoreDuplicates: true },
    );
    if (error) return failed("family_members", error);
    peopleSaved = true;
  }

  const { data: done, error: doneError } = await client
    .from("profiles")
    .update({ setup_completed: true })
    .eq("id", viewer.userId)
    .select("id");
  if (doneError || !done || done.length === 0) return failed("setup_completed", doneError);

  const { lastName, asks } = save.family ?? { lastName: "", asks: [] };
  const asked = await Promise.all(
    asks.map(async ({ personId, is }) => {
      const { error } = await client.rpc("family_link_ask_in_setup", { _person_id: personId, _asked_is: is, _last_name: lastName });
      if (error) logError("Family request from setup failed", error, { route: ROUTE, step: "family_link_ask_in_setup" });
      return !error;
    }),
  );
  return { ok: true, birthdayKept, familyFailed: asked.includes(false) };
}
