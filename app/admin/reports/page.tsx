import { Suspense } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { reportPhotoUrls } from "@/lib/messages/reportPhotos";
import { listOpenReports, listRemovedReports } from "@/lib/messages/reports";
import { resolveRequestOrgId } from "@/lib/org";
import { pageTitle } from "@/lib/pageTitle";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import { listDeletedContentReports, listOpenContentReports, type OpenContentReport } from "@/lib/reports/contentReports";
import { mintSignedUrls } from "@/lib/storage/read";
import { createClient } from "@/lib/supabase/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { ReportList } from "./ReportList";

export const generateMetadata = () => pageTitle("Reports");

// The layout has already turned away anyone who isn't a church admin.
async function Reports() {
  const supabase = await createClient();
  const orgId = await resolveRequestOrgId(supabase, { label: "Reports page" });
  if (!orgId) return <ErrorState thing="reports" />;
  const keys = loadPrayerKeys();
  const [reports, removed, content, deletedContent, timeZone] = await Promise.all([
    listOpenReports(supabase, orgId),
    listRemovedReports(supabase, orgId),
    listOpenContentReports(supabase, orgId, keys),
    listDeletedContentReports(supabase, orgId, keys),
    getOrgTimeZone(),
  ]);
  if (!reports || !removed || !content || !deletedContent) return <ErrorState thing="reports" />;
  const [photos, contentPhotos] = await Promise.all([reportPhotoUrls(orgId, reports), profilePhotoUrls(content)]);
  return (
    <ReportList
      reports={reports}
      removed={removed}
      photos={photos}
      timeZone={timeZone}
      content={content}
      deletedContent={deletedContent}
      contentPhotos={contentPhotos}
    />
  );
}

/**
 * A signed link to each reported profile's photo, by report id, while the
 * profile still has that photo: a new upload can reuse its link, so a photo
 * changed or deleted since has none.
 */
async function profilePhotoUrls(content: OpenContentReport[]): Promise<Record<string, string>> {
  const withPhoto = content.filter((report) => report.photo_url && report.has_photo);
  const urls = await mintSignedUrls(withPhoto.map((report) => report.photo_url));
  const byReport: Record<string, string> = {};
  withPhoto.forEach((report, index) => {
    const url = urls[index];
    if (url) byReport[report.id] = url;
  });
  return byReport;
}

export default function ReportsPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Reports"
        subtitle="Messages, prayer requests, comments and profiles members reported. You see a copy of what was reported and where it was posted, with any note, earlier messages and photos the member sent."
      />
      <Suspense fallback={<LoadingState thing="reports" />}>
        <Reports />
      </Suspense>
    </PageContainer>
  );
}
