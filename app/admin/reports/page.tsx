import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { resolveRequestOrgId } from "@/lib/org";
import { pageTitle } from "@/lib/pageTitle";
import { loadAdminReports } from "@/lib/reports/adminReports";
import { REPORTS_SUBTITLE } from "@/lib/reports/listCopy";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { ReportList } from "./ReportList";

export const generateMetadata = () => pageTitle("Reports");

// The layout has already turned away anyone who isn't a church admin.
async function Reports() {
  const supabase = await createClient();
  const orgId = await resolveRequestOrgId(supabase, { label: "Reports page" });
  if (!orgId) return <ErrorState thing="reports" />;
  const [loaded, timeZone] = await Promise.all([loadAdminReports(supabase, orgId), getOrgTimeZone()]);
  if (!loaded) return <ErrorState thing="reports" />;
  return <ReportList {...loaded} timeZone={timeZone} />;
}

export default function ReportsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Reports"
        subtitle={REPORTS_SUBTITLE}
      />
      <Suspense fallback={<LoadingState thing="reports" />}>
        <Reports />
      </Suspense>
    </PageContainer>
  );
}
