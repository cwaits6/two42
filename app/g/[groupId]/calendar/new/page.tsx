import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { CopyEventLoader } from "@/components/events/CopyEventLoader";
import { NewEventForm } from "@/components/events/NewEventForm";
import { createClient } from "@/lib/supabase/server";
import { getGroupCalendar } from "@/lib/groups/calendar";
import { groupPath } from "@/lib/groups/active";
import { requireGroupPermission } from "@/lib/groups/server";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { groupPageTitle } from "@/lib/pageTitle";
import { getGroupSettings } from "@/lib/groups/settings";
import { groupSharing } from "@/lib/calendar/sharing";
import { getMessagesOn } from "@/lib/messages/web";
import { GROUP_REMINDERS_DEFAULT, groupReminders } from "@/lib/events/reminders";
import { getEventCopy } from "@/lib/events/copySource";
import { getContactChoices } from "@/lib/events/gettingThereRead";

export const generateMetadata = groupPageTitle("Add event");

export default async function NewEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<{ copy?: string | string[]; occurrence?: string | string[] }>;
}) {
  const { groupId } = await params;
  const { copy: copyId, occurrence } = await searchParams;
  const group = await requireGroupPermission(groupId, "calendar");
  const supabase = await createClient();
  const user = await getOptionalUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("org_id")
    .eq("id", user.id)
    .single();
  if (!profile) redirect("/dashboard");

  if (copyId !== undefined) {
    if (typeof copyId !== "string") notFound();
    const [calendar, timeZone] = await Promise.all([getGroupCalendar(supabase, profile.org_id, group.id), getOrgTimeZone()]);
    const copy = await getEventCopy(group, {
      eventId: copyId,
      occurrence: typeof occurrence === "string" ? occurrence : undefined,
      viewer: { id: user.id, orgId: profile.org_id },
      timeZone,
    });
    if (copy === "gone") notFound();
    if (copy === "failed") {
      return (
        <PageContainer size="reading">
          <PageHeader title="Add event" backHref={groupPath(group.id, "/calendar")} backLabel="Back to Calendar" />
          <ErrorState thing="the event" />
        </PageContainer>
      );
    }
    return (
      <Suspense fallback={<FormLoading />}>
        <CopyEventLoader
          groupId={group.id}
          groupName={group.name}
          orgId={profile.org_id}
          calendarId={calendar?.id ?? null}
          timeZone={timeZone}
          groupSharing={groupSharing(copy.settings)}
          groupReminders={groupReminders(copy.settings)}
          messagesOn={copy.messagesOn}
          contactChoices={copy.contactChoices}
          copy={copy}
        />
      </Suspense>
    );
  }

  // The form still works without the group's settings: it says it is
  // following the sharing ones without naming them and saves nulls that
  // follow them, and the reminder starts on 1 day before.
  const [calendar, timeZone, settings, messagesOn, contactChoices] = await Promise.all([
    getGroupCalendar(supabase, profile.org_id, group.id),
    getOrgTimeZone(),
    getGroupSettings(supabase, profile.org_id, group.id).catch(() => null),
    getMessagesOn(),
    getContactChoices(group.id, null),
  ]);

  return (
    <Suspense fallback={<FormLoading />}>
      <NewEventForm
        groupId={group.id}
        groupName={group.name}
        orgId={profile.org_id}
        calendarId={calendar?.id ?? null}
        timeZone={timeZone}
        groupSharing={settings && groupSharing(settings)}
        groupReminders={settings ? groupReminders(settings) : GROUP_REMINDERS_DEFAULT}
        messagesOn={messagesOn}
        contactChoices={contactChoices}
      />
    </Suspense>
  );
}

function FormLoading() {
  return (
    <PageContainer size="reading">
      <PageHeader title="Add event" />
      <LoadingState thing="the form" />
    </PageContainer>
  );
}
