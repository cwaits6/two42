import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { LoadingState } from "@/components/states/LoadingState";
import { pageTitle } from "@/lib/pageTitle";
import { RoleChangesList, shownCount } from "./RoleChangesList";

export const generateMetadata = () => pageTitle("Role changes");

// The admin layout has already turned away anyone who isn't a church admin.
export default async function RoleChangesPage({
  searchParams,
}: {
  searchParams: Promise<{ shown?: string | string[] }>;
}) {
  const shown = shownCount((await searchParams).shown);
  return (
    <PageContainer>
      <PageHeader
        title="Role changes"
        subtitle="Each time someone became or stopped being a leader, was given or lost a permission, or joined or left a prayer team."
        backHref="/admin/settings"
        backLabel="Back to Church settings"
      />
      <Suspense fallback={<LoadingState thing="role changes" />}>
        <RoleChangesList shown={shown} />
      </Suspense>
    </PageContainer>
  );
}
