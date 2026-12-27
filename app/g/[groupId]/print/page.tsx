import { redirect } from "next/navigation";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { PrintScreen } from "@/components/directory/print/PrintScreen";
import { PRINT_LABEL } from "@/components/directory/print/printFlow";
import { groupPath } from "@/lib/groups/active";
import { getGroupMemberships, requireActiveGroup } from "@/lib/groups/server";
import { groupPageTitle } from "@/lib/pageTitle";
import { getOptionalUser } from "@/lib/supabase/current-user";

export const generateMetadata = groupPageTitle(PRINT_LABEL);

// Outside the directory's layout: the print screen needs none of its tabs or data, and the full width.
export default async function PrintPage({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  if (!(await getOptionalUser())) redirect("/login");
  const group = await requireActiveGroup(groupId);
  const memberships = await getGroupMemberships();
  // The current group first, then the member's other groups; never the whole church.
  const groups = [group, ...memberships.filter((m) => m.id !== group.id)].map(({ id, name }) => ({ id, name }));

  return (
    <PageContainer size="wide">
      <PageHeader title={PRINT_LABEL} backHref={groupPath(group.id, "/directory")} backLabel="Back to Directory" />
      <PrintScreen groupId={group.id} groups={groups} />
    </PageContainer>
  );
}
