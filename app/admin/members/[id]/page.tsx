import { createClient } from "@/lib/supabase/server";
import { redirect, notFound } from "next/navigation";
import { MemberFamilyCard } from "@/components/admin/MemberFamilyCard";
import { ProfileForm } from "@/components/profile/ProfileForm";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { isUuid } from "@/lib/groups/active";
import { displayName } from "@/lib/names";
import type { FamilyUnit } from "@/lib/types";
import { PROFILE_COLUMNS, type MemberEmail, type ProfileColumns } from "@/lib/profileColumns";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { pageTitle } from "@/lib/pageTitle";
import { STORED_MEMBER_ROLES, toUserRole } from "@/lib/roles";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { roleLockReason } from "../memberRoles";
import { MemberRole } from "./MemberRole";
import { MemberAccountActions } from "./MemberAccountActions";
import { logError } from "@/lib/log";
import { NoAccountBadge } from "@/components/people/NoAccountBadge";
import { readProfileRecords } from "@/lib/integrations/records/profileRecords";

export const generateMetadata = () => pageTitle("Edit member");

interface EditMemberPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditMemberPage({ params }: EditMemberPageProps) {
  const { id } = await params;
  const supabase = await createClient();

  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: currentProfile } = await supabase
    .from("profiles")
    .select("role, family_id, relationship")
    .eq("id", user.id)
    .single();

  if (currentProfile?.role !== "admin") redirect("/dashboard");
  if (!isUuid(id)) notFound();

  const [person, address, families, admins] = await Promise.all([
    supabase
      .from("profiles")
      .select(`${PROFILE_COLUMNS}, has_login`)
      .eq("id", id)
      .maybeSingle<ProfileColumns & { has_login: boolean }>(),
    supabase.rpc("admin_member_emails").eq("profile_id", id).maybeSingle<MemberEmail>(),
    supabase
      .from("family_units")
      .select("*")
      .order("family_name")
      .returns<FamilyUnit[]>(),
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin"),
  ]);

  // The form saves its Email field and household picker as they open, so it
  // must not open blank over a read that failed.
  if (person.error) logError("Failed to load the member", person.error, { route: "/admin/members/[id]" });
  if (address.error) logError("Failed to load the member's email", address.error, { route: "/admin/members/[id]" });
  if (families.error) logError("Failed to load households", families.error, { route: "/admin/members/[id]" });
  if (person.error || address.error || families.error) {
    return (
      <PageContainer size="reading">
        <PageHeader title="Edit member" backHref="/admin/members" backLabel="Back to Members" />
        <ErrorState thing="this member" />
      </PageContainer>
    );
  }
  // RLS returns no row for a member of another church.
  if (!person.data) notFound();
  const { has_login: hasLogin, ...columns } = person.data;
  const profile = { ...columns, email: address.data?.email ?? null };
  // An unknown count reads as one, the stricter of the two reasons the viewer's own role is locked.
  // A HEAD response has no body, so a failed count may carry no error and never a code.
  if (admins.error || admins.count === null) {
    logError("Failed to count church admins", admins.error, {
      route: "/admin/members/[id]",
      ids: { status: admins.status },
    });
  }
  const adminCount = admins.count ?? 1;
  // Read only for a member without an account, whose card offers the two ways
  // to give them one. A failed read is shown on that card alone: the editor
  // below does not depend on it.
  let memberGroups: { id: string; name: string }[] | null = [];
  let accounts: { id: string; name: string }[] | null = [];
  if (!hasLogin) {
    const [groupRows, accountRows] = await Promise.all([
      supabase
        .from("group_members")
        .select("group:groups!inner(id, name)")
        .eq("profile_id", profile.id)
        .returns<{ group: { id: string; name: string } }[]>(),
      fetchAll((from, to) =>
        supabase
          .from("profiles")
          .select("id, first_name, last_name, preferred_name")
          .eq("has_login", true)
          .in("role", [...STORED_MEMBER_ROLES])
          .order("last_name")
          .order("first_name")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (groupRows.error) {
      logError("Failed to load the member's groups", groupRows.error, { route: "/admin/members/[id]" });
      memberGroups = null;
    } else {
      memberGroups = (groupRows.data ?? []).map((row) => row.group).sort((a, b) => a.name.localeCompare(b.name));
    }
    if (accountRows.error) {
      logError("Failed to load the church's accounts", accountRows.error, { route: "/admin/members/[id]" });
      accounts = null;
    } else {
      accounts = (accountRows.data ?? []).map((row) => ({ id: row.id, name: displayName(row) }));
    }
  }
  const [records, primaries] = await Promise.all([
    readProfileRecords([profile.id]),
    hasLogin
      ? fetchAll((from, to) =>
          supabase
            .from("profiles")
            .select("family_id")
            .eq("relationship", "primary")
            .eq("has_login", true)
            .not("family_id", "is", null)
            .neq("id", profile.id)
            .order("id")
            .range(from, to),
        )
      : null,
  ]);
  if (primaries?.error) {
    logError("Failed to load the households' primaries", primaries.error, { route: "/admin/members/[id]" });
  }
  if (!records.ok || primaries?.error) {
    return (
      <PageContainer>
        <PageHeader title="Edit member" backHref="/admin/members" backLabel="Back to Members" />
        <ErrorState thing="this member" />
      </PageContainer>
    );
  }

  return (
    <PageContainer size="reading">
      <PageHeader
        title="Edit member"
        subtitle={displayName(profile)}
        backHref="/admin/members"
        backLabel="Back to Members"
      />

      {hasLogin ? (
        <MemberRole
          member={{ id: profile.id, name: displayName(profile), role: toUserRole(profile.role) }}
          lockReason={roleLockReason(profile.id, user.id, adminCount)}
        />
      ) : (
        <div className="mb-8 rounded-2xl border border-border bg-card px-5 py-4">
          <NoAccountBadge className="text-base" />
          <p className="mt-2 text-base text-muted-foreground">
            A leader added this member. They cannot sign in, so they have no church role here.
          </p>
          <MemberAccountActions
            member={{ id: profile.id, name: displayName(profile), email: profile.email ?? "" }}
            groups={memberGroups}
            accounts={accounts}
          />
        </div>
      )}

      <ProfileForm
        profile={profile}
        families={families.data ?? []}
        isAdmin={true}
        // Caller context (not a precomputed boolean) so the form can
        // re-derive avatar-write eligibility after it saves a family
        // reassignment — a boolean computed here from the initial
        // profile.family_id goes stale the moment the admin moves the
        // member in or out of their household.
        avatarCaller={{
          id: user.id,
          family_id: currentProfile.family_id,
          relationship: currentProfile.relationship,
        }}
        records={records.byProfile[profile.id]}
        withoutAccount={!hasLogin}
        householdsWithPrimary={primaries?.data?.flatMap((p) => p.family_id ?? []) ?? null}
      />

      <MemberFamilyCard
        member={{
          id: profile.id,
          first_name: profile.first_name,
          last_name: profile.last_name,
          preferred_name: profile.preferred_name,
          suffix: profile.suffix,
        }}
        canAct={!hasLogin && profile.role !== "pending"}
      />
    </PageContainer>
  );
}
