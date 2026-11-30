import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { groupPath } from "@/lib/groups/active";
import { requireGroupPermission } from "@/lib/groups/server";
import { groupPageTitle } from "@/lib/pageTitle";
import { SeriesForm } from "../../SeriesForm";
import { logError } from "@/lib/log";

export const generateMetadata = groupPageTitle("Edit series");

export default async function EditSeriesPage({
  params,
}: {
  params: Promise<{ groupId: string; id: string }>;
}) {
  const { groupId, id } = await params;
  const group = await requireGroupPermission(groupId, "lessons");
  const supabase = await createClient();

  const { data: series, error } = await supabase
    .from("lecture_series")
    .select("id, name, teacher, is_archived")
    .eq("id", id)
    .eq("group_id", group.id)
    .maybeSingle();
  if (error) {
    logError("Failed to load series", error, { route: "/g/[groupId]/lectures/series/[id]/edit" });
  } else if (!series) {
    notFound();
  }

  return (
    <PageContainer size="reading">
      <PageHeader
        title="Edit series"
        subtitle={`Posting to ${group.name}`}
        backHref={groupPath(group.id, "/lectures/series")}
        backLabel="Back to Series"
      />
      {series ? <SeriesForm groupId={group.id} series={series} /> : <ErrorState thing="this series" />}
    </PageContainer>
  );
}
