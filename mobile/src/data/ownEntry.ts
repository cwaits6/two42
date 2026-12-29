import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { socialProfileLinks } from "@/shared/socialProfiles";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts } from "./backend";
import type { HouseholdRow } from "./directoryReads";
import { PROFILE_COLUMNS } from "./profileColumns";
import type { DirectoryPerson, GroupChip, OwnProfile, Viewer } from "./types";

const ROUTE = "/profile/preview";

/** The member's entry as the directory shows it to others, or that their details are hidden from it. */
export type OwnDirectoryEntry<Household = HouseholdRow> =
  | { unlisted: true }
  | ({ unlisted: false; person: DirectoryPerson & PartRead; household: Household | null } & PartRead);

type Team = GroupChip & { display_order: number };

/**
 * The member's own profile shaped as profiles_directory returns it, so the
 * preview shows what other members see. The address comes from
 * get_own_email(), and is left out when they hide it.
 */
export async function readOwnDirectoryEntry(
  client: SupabaseClient,
  viewer: Viewer,
  householdColumns: string,
): Promise<OwnDirectoryEntry> {
  const [profile, email, teams] = await Promise.all([
    client.from("profiles").select(PROFILE_COLUMNS).eq("org_id", viewer.orgId).eq("id", viewer.userId).maybeSingle(),
    client.rpc("get_own_email"),
    client
      .from("team_members")
      .select("teams(id, name, color, icon, display_order)")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", viewer.userId),
  ]);
  const failure = profile.error ?? email.error ?? (profile.data ? null : { code: "no_rows" });
  if (failure) throw new ReadError(logError("Own directory entry read failed", failure, { route: ROUTE, step: "profiles" }), failure);
  // The preview still shows without the teams, as it does on the web.
  if (teams.error) logWarn("Own teams read failed", teams.error, { route: ROUTE, step: "team_members" });

  const own = profile.data as unknown as OwnProfile & { bio: string | null };
  if (own.is_unlisted) return { unlisted: true };

  const groups = ((teams.data ?? []) as unknown as { teams: Team | null }[])
    .map((row) => row.teams)
    .filter((team): team is Team => !!team)
    .sort((a, b) => a.display_order - b.display_order)
    .map(({ id, name, color, icon }) => ({ id, name, color, icon }));

  let household: HouseholdRow | null = null;
  let householdError: unknown = null;
  if (own.family_id) {
    const { data, error } = await client
      .from("families_directory_full")
      .select(`${householdColumns}, anniversary_month, anniversary_day, anniversary_year, members, family_members_list`)
      .eq("org_id", viewer.orgId)
      .eq("id", own.family_id)
      .maybeSingle();
    if (error) logWarn("Own household entry read failed", error, { route: ROUTE, step: "families_directory_full" });
    householdError = error;
    const row = error ? null : (data as unknown as HouseholdRow | null);
    household = row && {
      ...row,
      members: Array.isArray(row.members) ? row.members : [],
      family_members_list: Array.isArray(row.family_members_list) ? row.family_members_list : [],
    };
  }

  return {
    unlisted: false,
    household,
    ...unreadParts([householdError, "household"]),
    person: {
      id: own.id,
      first_name: own.first_name,
      last_name: own.last_name,
      preferred_name: own.preferred_name,
      suffix: own.suffix,
      relationship: own.relationship,
      family_id: own.family_id,
      email: own.hide_email || typeof email.data !== "string" ? null : email.data,
      phone_mobile: own.phone_mobile,
      phone_home: own.phone_home,
      phone_work: own.phone_work,
      address_line1: own.address_line1,
      address_line2: own.address_line2,
      city: own.city,
      state: own.state,
      postal_code: own.postal_code,
      birth_month: own.birth_month,
      birth_day: own.birth_day,
      birth_year: own.birth_year,
      occupation: own.occupation,
      employer: own.employer,
      groups,
      avatar_url: own.avatar_url,
      bio: own.bio,
      gender: own.gender,
      phonetic_first_name: own.phonetic_first_name,
      phonetic_last_name: own.phonetic_last_name,
      work_email: own.work_email,
      website_url: own.website_url,
      website_kind: own.website_kind,
      // Rebuilt from the usernames by the same rule as profiles_directory.
      social_profiles: socialProfileLinks(own.social_profiles),
      ...unreadParts([teams.error, "groups"]),
    },
  };
}
