import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { redirect } from "next/navigation";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { ProfileHouseholdTabs } from "@/components/profile/ProfileHouseholdTabs";
import { canEditSpouseProfiles as computeCanEditSpouseProfiles, type HasLogin, type HouseholdSummary } from "@/lib/household";
import type { Profile, FamilyUnit, FamilyMember } from "@/lib/types";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { isMemberRole } from "@/lib/roles";
import { pageTitle } from "@/lib/pageTitle";
import { PROFILE_COLUMNS, type ProfileColumns } from "@/lib/profileColumns";
import { logError } from "@/lib/log";
import { todayIn } from "@/lib/serving/dates";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import {
  readHouseholdRecords,
  readProfileRecords,
  readSuggestedChildren,
} from "@/lib/integrations/records/profileRecords";
import { changeableFilled } from "@/lib/integrations/records/labels";
import { RecordsNotice } from "@/components/profile/RecordsNotice";
import type { OwnMemberSince } from "@/components/profile/ProfileForm";

type OwnSinceRow = { group_id: string; since_year: number | null; since_month: number | null; since_day: number | null };

export const generateMetadata = () => pageTitle("My profile");

export default async function ProfilePage() {
  const supabase = await createClient();

  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const [{ data: row }, { data: ownEmail, error: emailError }] = await Promise.all([
    supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", user.id).single<ProfileColumns>(),
    supabase.rpc("get_own_email"),
  ]);

  if (!row) redirect("/dashboard");
  const profile = { ...row, email: ownEmail };
  if (!isMemberRole(profile.role)) {
    redirect("/dashboard");
  }

  // New members must complete the setup wizard before editing their profile
  if (!profile.setup_completed) {
    redirect("/profile/setup");
  }

  const header = (
    <PageHeader title="My profile" subtitle="Your contact details and your household." />
  );

  if (emailError) {
    logError("Failed to load own email", emailError, { route: "/profile" });
    return (
      <PageContainer>
        {header}
        <ErrorState thing="your profile" />
      </PageContainer>
    );
  }

  // The dates are per group, so the form needs the member's groups by name.
  const [groupsRes, sinceRes] = await Promise.all([
    supabase
      .from("group_members")
      .select("group_id, groups(name)")
      .eq("profile_id", user.id)
      .returns<{ group_id: string; groups: { name: string } | null }[]>(),
    supabase.rpc("own_member_since"),
  ]);
  const datesError = groupsRes.error ?? sinceRes.error;
  if (datesError) {
    logError("Failed to load Member since", datesError, { route: "/profile" });
    return (
      <PageContainer>
        {header}
        <ErrorState thing="your profile" />
      </PageContainer>
    );
  }
  const today = todayIn(await getOrgTimeZone());
  const sinceByGroup = new Map(
    ((sinceRes.data ?? []) as OwnSinceRow[]).map((row) => [
      row.group_id,
      row.since_year !== null && row.since_month !== null
        ? { year: row.since_year, month: row.since_month, day: row.since_day }
        : null,
    ]),
  );
  const memberSince: OwnMemberSince = {
    today,
    groups: (groupsRes.data ?? [])
      .map((row) => ({
        id: row.group_id,
        name: row.groups?.name ?? "",
        since: sinceByGroup.get(row.group_id) ?? null,
      }))
      .filter((group) => group.name)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };

  let family: FamilyUnit | null = null;
  let householdProfiles: ((Profile & HasLogin) | HouseholdSummary)[] = [];
  let familyMembers: FamilyMember[] = [];

  // Only primary/spouse can open the edit sheet for other household members,
  // so only they need full rows — everyone else only ever sees name/avatar/relationship.
  const canEditSpouseProfiles = computeCanEditSpouseProfiles(profile);

  if (profile.family_id) {
    const [familyRes, othersRes, fmsRes] = await Promise.all([
      supabase
        .from("family_units")
        .select("*")
        .eq("id", profile.family_id)
        .maybeSingle<FamilyUnit>(),
      // Other household members with a profile. Full rows only for viewers who can
      // open the edit sheet, so it can populate the form without a second
      // fetch; everyone else gets the narrow field list the list actually renders.
      canEditSpouseProfiles
        ? supabase
            .from("profiles")
            .select(`${PROFILE_COLUMNS}, has_login`)
            .eq("family_id", profile.family_id)
            .neq("id", user.id)
            .order("first_name")
            .returns<(ProfileColumns & HasLogin)[]>()
        : supabase
            .from("profiles")
            .select("id, first_name, last_name, preferred_name, suffix, relationship, gender, role, avatar_url, phone_mobile, has_login")
            .eq("family_id", profile.family_id)
            .neq("id", user.id)
            .order("first_name")
            .returns<HouseholdSummary[]>(),
      // Household people without accounts (children etc.)
      supabase
        .from("family_members")
        .select("*")
        .eq("family_id", profile.family_id)
        .is("claimed_profile_id", null)
        .order("relationship")
        .returns<FamilyMember[]>(),
    ]);
    // Never render an empty household over a query error.
    const queryError = familyRes.error ?? othersRes.error ?? fmsRes.error;
    if (queryError) {
      logError("Failed to load household data", queryError, { route: "/profile" });
      return (
        <PageContainer>
          {header}
          <ErrorState thing="your household" />
        </PageContainer>
      );
    }
    family = familyRes.data ?? null;
    // Nobody in a household reads another person's address; the edit sheet
    // leaves the field out.
    householdProfiles = canEditSpouseProfiles
      ? ((othersRes.data ?? []) as (ProfileColumns & HasLogin)[]).map((p) => ({ ...p, email: null }))
      : ((othersRes.data ?? []) as HouseholdSummary[]);
    familyMembers = fmsRes.data ?? [];
  }

  // Private buckets: exchange every stored avatar/photo URL for a
  // signed URL in one batch before the data reaches client renders. The
  // upload paths keep persisting raw URLs — this only touches what's shown.
  const [signed, recordsRead, householdRead, suggestedChildren] = await Promise.all([
    mintSignedUrls([
    profile.avatar_url,
    family?.photo_url,
    ...householdProfiles.map((p) => p.avatar_url),
    ...familyMembers.map((fm) => fm.avatar_url),
    ]),
    readProfileRecords([user.id, ...householdProfiles.map((p) => p.id)], user.id),
    family ? readHouseholdRecords(family.id) : Promise.resolve({ ok: true, records: null } as const),
    family && canEditSpouseProfiles ? readSuggestedChildren(family.id) : Promise.resolve([]),
  ]);
  if (!recordsRead.ok || !householdRead.ok) {
    return (
      <PageContainer>
        {header}
        <ErrorState thing="your profile" />
      </PageContainer>
    );
  }
  const records = recordsRead.byProfile[user.id];
  profile.avatar_url = signed[0];
  if (family) family.photo_url = signed[1];
  householdProfiles.forEach((p, i) => {
    p.avatar_url = signed[2 + i];
  });
  familyMembers.forEach((fm, i) => {
    fm.avatar_url = signed[2 + householdProfiles.length + i];
  });

  return (
    <PageContainer>
      {header}

      {records.noticeDue && (
        <RecordsNotice
          profileId={profile.id}
          fields={changeableFilled(records, { records: householdRead.records, canEdit: canEditSpouseProfiles }).map(({ label, href }) => ({ label, href }))}
        />
      )}

      <ProfileHouseholdTabs
        profile={profile}
        records={records}
        householdRecords={recordsRead.byProfile}
        householdDetailRecords={householdRead.records}
        suggestedChildren={suggestedChildren}
        family={family}
        householdProfiles={householdProfiles}
        familyMembers={familyMembers}
        today={today}
        memberSince={memberSince}
      />
    </PageContainer>
  );
}
