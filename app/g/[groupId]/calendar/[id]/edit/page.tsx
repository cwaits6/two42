import { Suspense } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireActiveGroup } from "@/lib/groups/server";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { groupPath, isUuid } from "@/lib/groups/active";
import type { Event } from "@/lib/types";
import { EditEventForm } from "./EditEventForm";
import { groupPageTitle } from "@/lib/pageTitle";
import { getGroupSettings } from "@/lib/groups/settings";
import { groupSharing } from "@/lib/calendar/sharing";
import { getEventAccess, getEventHosts } from "@/lib/events/hosts";
import { logError } from "@/lib/log";

export const generateMetadata = groupPageTitle("Edit event");

export default async function EditEventPage({
  params,
}: {
  params: Promise<{ groupId: string; id: string }>;
}) {
  const { groupId, id } = await params;
  const group = await requireActiveGroup(groupId);
  if (!isUuid(id)) notFound();
  const access = await getEventAccess(group, id);
  if (access !== "failed" && !access.canManage) notFound();
  const supabase = await createClient();
  const [{ data: event, error }, timeZone] = await Promise.all([
    supabase.from("events").select("*").eq("id", id).eq("group_id", group.id).maybeSingle(),
    getOrgTimeZone(),
  ]);

  if (error) logError("Failed to load the event to edit", error, { route: "/g/[groupId]/calendar/[id]/edit" });
  if (error || access === "failed") {
    return (
      <PageContainer size="reading">
        <PageHeader
          title="Edit event"
          backHref={groupPath(group.id, "/calendar")}
          backLabel="Back to Calendar"
        />
        <ErrorState thing="the event" />
      </PageContainer>
    );
  }
  if (!event) notFound();

  // The event row came through RLS, so its org_id is the caller's own. The
  // form still works without the group's settings: it follows them unnamed.
  const [settings, hosts] = await Promise.all([
    getGroupSettings(supabase, event.org_id, group.id).catch(() => null),
    // One date's form doesn't show them: they belong to the series.
    event.series_id ? null : getEventHosts(group, event),
  ]);

  // The form reads the occurrence date from the URL.
  return (
    <Suspense
      fallback={
        <PageContainer size="reading">
          <PageHeader title="Edit event" />
          <LoadingState thing="the event" />
        </PageContainer>
      }
    >
      <EditEventForm
        groupId={group.id}
        event={event as Event}
        timeZone={timeZone}
        groupSharing={settings && groupSharing(settings)}
        groupRemindersOff={settings ? !settings.event_reminders_enabled : false}
        coHosts={hosts && hosts.coHosts}
        canDelete={access.canDelete}
      />
    </Suspense>
  );
}
