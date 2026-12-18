import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { reportPhotoUrls } from "@/lib/messages/reportPhotos";
import { listOpenReports, listRemovedReports } from "@/lib/messages/reports";
import { resolveRequestOrgId } from "@/lib/org";
import { pageTitle } from "@/lib/pageTitle";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { ReportList } from "./ReportList";

export const generateMetadata = () => pageTitle("Reports");

// The layout has already turned away anyone who isn't a church admin.
async function Reports() {
  const supabase = await createClient();
  const orgId = await resolveRequestOrgId(supabase, { label: "Reports page" });
  if (!orgId) return <ErrorState thing="reports" />;
  const [reports, removed, timeZone] = await Promise.all([
    listOpenReports(supabase, orgId),
    listRemovedReports(supabase, orgId),
    getOrgTimeZone(),
  ]);
  if (!reports || !removed) return <ErrorState thing="reports" />;
  const photos = await reportPhotoUrls(orgId, reports);
  return <ReportList reports={reports} removed={removed} photos={photos} timeZone={timeZone} />;
}

export default function ReportsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Reports"
        subtitle="Messages members reported. You see the reported message, and any earlier messages and photos the member sent with it."
      />
      <Suspense fallback={<LoadingState thing="reports" />}>
        <Reports />
      </Suspense>
    </PageContainer>
  );
}
