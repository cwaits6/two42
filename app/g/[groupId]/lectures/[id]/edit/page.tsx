import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { groupPath } from "@/lib/groups/active";
import { requireActiveGroup } from "@/lib/groups/server";
import { can } from "@/lib/groups/permissions";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { groupPageTitle } from "@/lib/pageTitle";
import { readList } from "@/lib/supabase/readList";
import { LessonForm } from "../../LessonForm";
import { lessonDraftFrom } from "../../lessonDraft";
import { logError } from "@/lib/log";

export const generateMetadata = groupPageTitle("Edit lesson");

export default async function EditLessonPage({
  params,
}: {
  params: Promise<{ groupId: string; id: string }>;
}) {
  const { groupId, id } = await params;
  const group = await requireActiveGroup(groupId);
  const canManage = can(group, "lessons");
  const [supabase, user] = await Promise.all([createClient(), getOptionalUser()]);

  const [lessonRead, seriesRead] = await Promise.all([
    supabase
      .from("lectures")
      .select("id, series_id, title, video_url, lecture_date, description, summary, created_by")
      .eq("id", id)
      .eq("group_id", group.id)
      .maybeSingle(),
    supabase
      .from("lecture_series")
      .select("id, name, teacher")
      .eq("group_id", group.id)
      .order("created_at", { ascending: false }),
  ]);
  if (lessonRead.error) {
    logError("Failed to load lesson", lessonRead.error, { route: "/g/[groupId]/lectures/[id]/edit" });
  } else if (!lessonRead.data || (!canManage && (user === null || lessonRead.data.created_by !== user.id))) {
    notFound();
  }
  const lesson = lessonRead.data;
  const series = readList(seriesRead, "lesson series");

  return (
    <PageContainer size="reading">
      <PageHeader
        title="Edit lesson"
        subtitle={`Posting to ${group.name}`}
        backHref={groupPath(group.id, "/lectures")}
        backLabel="Back to Lessons"
      />
      {!lesson || series === null ? (
        <ErrorState thing="this lesson" />
      ) : (
        <LessonForm
          groupId={group.id}
          series={series}
          initial={lessonDraftFrom(lesson)}
          lesson={{ id: lesson.id, title: lesson.title }}
          canManage={canManage}
        />
      )}
    </PageContainer>
  );
}
