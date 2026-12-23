import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { FundForm } from "@/components/giving/FundForm";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import {
  givingStewardsCanManage,
  loadFundFormData,
} from "@/lib/giving/server";
import { groupPath } from "@/lib/groups/active";
import { requireActiveGroup } from "@/lib/groups/server";
import { can } from "@/lib/groups/permissions";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { readHiddenPeople } from "@/lib/people/readHiddenPeople";
import { groupPageTitle } from "@/lib/pageTitle";
import { todayIn } from "@/lib/serving/dates";
import { getOrgTimeZone } from "@/lib/time/orgZone";

export const generateMetadata = groupPageTitle("Add fund");

export default async function NewFundPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = await params;
  const group = await requireActiveGroup(groupId);
  const giveHref = groupPath(group.id, "/give");
  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, org_id")
    .eq("id", user.id)
    .single();
  if (!profile || profile.role === "pending") redirect("/dashboard");
  const canManageGiving = can(group, "giving");

  const stewardsCanManage = await givingStewardsCanManage(supabase, profile.org_id);
  if (!canManageGiving && !stewardsCanManage) redirect(giveHref);

  const [{ members, failed }, timeZone] = await Promise.all([
    readHiddenPeople().then((hidden) => loadFundFormData(supabase, profile.org_id, group.id, hidden)),
    getOrgTimeZone(),
  ]);

  return (
    <PageContainer>
      <PageHeader title="Add fund" backHref={giveHref} backLabel="Back to Give" />
      {failed ? (
        <ErrorState thing="the fund form" />
      ) : (
        <FundForm
          fund={null}
          members={members}
          currentUserId={user.id}
          canManageGiving={canManageGiving}
          groupId={group.id}
          groupName={group.name}
          backHref={giveHref}
          today={todayIn(timeZone)}
        />
      )}
    </PageContainer>
  );
}
