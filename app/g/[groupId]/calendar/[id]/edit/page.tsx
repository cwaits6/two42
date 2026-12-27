import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOptionalUser } from "@/lib/supabase/current-user";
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
import { dateState, isCancelledDate, type CancelTarget } from "@/lib/events/cancelled";
import { nextComingDate } from "@/lib/events/comingDates";
import { seriesDateOn } from "@/lib/events/seriesDate";
import { getEventAccess, getEventHosts } from "@/lib/events/hosts";
import { eventRootId } from "@/lib/events/coHosts";
import { getContactChoices, getGettingThereValues } from "@/lib/events/gettingThereRead";
import { QUESTION_COLUMNS, questionsFrom, type QuestionRow } from "@/lib/events/questions";
import { mintSignedUrl } from "@/lib/storage/read";
import { getMessagesOn } from "@/lib/messages/web";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { dayKey, formatInZone } from "@/lib/time/zone";
import type { CancelChoices } from "./CancelEventActions";

export const generateMetadata = groupPageTitle("Edit event");

export default async function EditEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string; id: string }>;
  searchParams: Promise<{ occurrence?: string }>;
}) {
  const { groupId, id } = await params;
  const { occurrence } = await searchParams;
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
  const cancelling = await cancelChoices(supabase, group.id, event as Event, occurrence, timeZone);
  if (cancelling === "deleted") notFound();
  // Only a restore makes a cancelled event or date on again, and its page holds that.
  if (cancelling === "cancelled") {
    const query = occurrence ? `?occurrence=${encodeURIComponent(occurrence)}` : "";
    redirect(groupPath(group.id, `/calendar/${id}${query}`));
  }

  // The event row came through RLS, so its org_id is the caller's own. The
  // form still works without the group's settings: it follows them unnamed.
  const [settings, hosts, questions, messagesOn, user, gettingThere, contactChoices, coverSrc] = await Promise.all([
    getGroupSettings(supabase, event.org_id, group.id).catch(() => null),
    // One date's form doesn't show them: they belong to the series.
    event.series_id ? null : getEventHosts(group, event),
    event.series_id ? null : getQuestions(supabase, event.id),
    getMessagesOn(),
    getOptionalUser(),
    // These belong to the whole event, so a moved date's form reads its series'.
    event.series_id
      ? getGettingThereValues(group, event)
      : {
          parking: event.parking,
          entrance: event.entrance,
          accessibility: event.accessibility,
          contact_profile_id: event.contact_profile_id,
        },
    getContactChoices(group.id, eventRootId(event)),
    // One date's form has no control for it: the photo is the whole event's.
    event.series_id ? null : mintSignedUrl(event.cover_photo_url),
  ]);
  // Only the person who made the event chooses, and on the whole event.
  const showAsHost =
    !event.series_id && !!user && event.created_by === user.id ? (event as Event).show_maker_as_host : null;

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
        showAsHost={showAsHost}
        questions={questions}
        canDelete={access.canDelete}
        cancelChoices={cancelling}
        messagesOn={messagesOn}
        gettingThere={gettingThere}
        contactChoices={contactChoices}
        coverSrc={coverSrc}
      />
    </Suspense>
  );
}

/**
 * What of the event a host can still cancel: with a date open, that date and every date; else the event.
 * Only what hasn't started counts, by each date's own start. When the dates can't be read, both are
 * offered and the database decides.
 */
async function cancelChoices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  groupId: string,
  event: Event,
  occurrence: string | undefined,
  timeZone: string,
): Promise<CancelChoices | "cancelled" | "deleted"> {
  const own = dateState(event, event.start_time);
  if (own === "deleted" && event.series_id) return "deleted";
  if (event.event_cancelled_at || isCancelledDate(own)) return "cancelled";

  const eventId = event.series_id ?? event.id;
  const repeats = !!event.series_id || !!event.recurrence_frequency;
  const now = new Date();
  const opened = event.series_id || !repeats ? event.start_time : occurrence && !isNaN(Date.parse(occurrence)) ? occurrence : null;
  const date = dayKey(event.series_occurrence_date ?? opened ?? event.start_time, timeZone);
  const labelOf = (start: string) => formatInZone(start, timeZone, { weekday: "long", month: "long", day: "numeric" });
  const isComing = (start: string | null | undefined) => !!start && Date.parse(start) > now.getTime();
  if (!repeats) return { eventId, date, dateLabel: labelOf(event.start_time), targets: isComing(event.start_time) ? ["event"] : [] };

  const { data, error } = await fetchAll((from, to) =>
    supabase
      .from("events")
      .select("*")
      .eq("group_id", groupId)
      .or(`id.eq.${eventId},series_id.eq.${eventId}`)
      .order("id")
      .range(from, to),
  );
  if (error) logError("Failed to load the event's dates", error, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
  const rows = (data ?? []) as Event[];
  const held = rows.filter((e) => e.series_occurrence_date && dayKey(e.series_occurrence_date, timeZone) === date);
  const live = held.find((e) => !e.is_cancelled);
  if (!event.series_id && opened && held.length > 0 && !live) return held.some((e) => e.date_cancelled_at) ? "cancelled" : "deleted";
  // A link keeps the time it was made with, and the date may have moved since.
  const start = event.series_id || !opened ? opened : (live?.start_time ?? seriesDateOn(event, opened, timeZone)?.start_time);
  const targets: CancelTarget[] = [
    ...(isComing(start) ? (["date"] as const) : []),
    ...(error || nextComingDate(rows, timeZone, now) ? (["series"] as const) : []),
  ];
  return { eventId, date, dateLabel: labelOf(start ?? opened ?? event.start_time), targets };
}

/** Null when either read failed: a form that can't tell what is answered would offer changes the save refuses. */
async function getQuestions(supabase: Awaited<ReturnType<typeof createClient>>, eventId: string) {
  const [asked, answered] = await Promise.all([
    supabase.from("event_questions").select(QUESTION_COLUMNS).eq("event_id", eventId),
    supabase.rpc("event_answered_questions", { _event_id: eventId }),
  ]);
  const error = asked.error ?? answered.error;
  if (error) {
    logError("Failed to load the event's questions", error, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
    return null;
  }
  return { asked: questionsFrom((asked.data ?? []) as QuestionRow[]), answeredIds: (answered.data ?? []) as string[] };
}
