import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { AddToCalendarButton } from "@/components/events/AddToCalendarButton";
import { EventAnswer } from "@/components/events/EventAnswer";
import { EventMap } from "@/components/events/EventMap";
import { SubscribeToEventButton } from "@/components/events/SubscribeToEventButton";
import { AttendeeStrip, type Attendee } from "./_components/AttendeeStrip";
import { HostedBy } from "./_components/HostedBy";
import { JoinMeetingBlock } from "@/components/events/JoinMeetingBlock";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { hasMeeting, notesWithMeeting, type MeetingFields } from "@/lib/meetings";
import { Button } from "@/components/ui/button";
import { Pencil } from "lucide-react";
import { groupPath } from "@/lib/groups/active";
import { requireActiveGroup } from "@/lib/groups/server";
import type { Event, RsvpStatus } from "@/lib/types";
import type { HeldStatuses, HouseholdPerson } from "@/lib/events/householdReply";
import {
  COUNTS_COLUMNS,
  countsFor,
  householdEntries,
  NO_COUNTS,
  shownCounts,
  type AnswerCounts,
  type CountsRow,
  type HeadCountSettings,
  type HeadCountTotals,
} from "@/lib/events/headCounts";
import { replyDateFilter, replyKey, replyOpen, repliesForDate } from "@/lib/events/replies";
import { orderedHosts } from "@/lib/events/coHosts";
import { getEventAccess, getEventHosts } from "@/lib/events/hosts";
import { logError } from "@/lib/log";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { dayKey, formatEventTime, formatInZone } from "@/lib/time/zone";
import { pageTitle } from "@/lib/pageTitle";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ groupId: string; id: string }>;
}) {
  const { groupId, id } = await params;
  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("title")
    .eq("id", id)
    .eq("group_id", groupId)
    .eq("is_cancelled", false)
    .maybeSingle();

  return pageTitle(event?.title ?? "Event", { groupId });
}

// ── MetaCell: a single column in the meta strip ──────────────────────────────
function MetaCell({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string | null;
}) {
  return (
    <div>
      <div className="font-sans text-base uppercase tracking-[1.8px] text-muted-foreground font-semibold">
        {label}
      </div>
      <div className="font-serif text-[22px] font-medium text-foreground mt-1 leading-tight tracking-tight">
        {value}
      </div>
      {sub && (
        <div className="font-sans text-base text-muted-foreground mt-0.5">
          {sub}
        </div>
      )}
    </div>
  );
}

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string; id: string }>;
  searchParams: Promise<{ occurrence?: string }>;
}) {
  const { groupId, id } = await params;
  const group = await requireActiveGroup(groupId);
  const lecturesHref = groupPath(group.id, "/lectures");
  const { occurrence } = await searchParams;
  const supabase = await createClient();
  const timeZone = await getOrgTimeZone();

  // A cross-group id is not found, never a different status; so is a
  // cancelled date of a repeating event.
  const { data: eventRaw } = await supabase
    .from("events")
    .select("*")
    .eq("id", id)
    .eq("group_id", group.id)
    .eq("is_cancelled", false)
    .maybeSingle();

  if (!eventRaw) notFound();

  const event = eventRaw as Event;

  const user = await getOptionalUser();

  // Formatting helpers.
  // When viewing a specific occurrence of a recurring series, shift the displayed
  // start/end times to that occurrence's date while preserving the event duration.
  let displayStartTime = event.start_time;
  let displayEndTime = event.end_time;

  if (occurrence && event.recurrence_frequency && !event.series_id) {
    try {
      const occurrenceISO = decodeURIComponent(occurrence);
      const parsedOccurrence = new Date(occurrenceISO);
      if (!isNaN(parsedOccurrence.getTime())) {
        displayStartTime = occurrenceISO;
        if (event.end_time) {
          const duration =
            new Date(event.end_time).getTime() - new Date(event.start_time).getTime();
          displayEndTime = new Date(parsedOccurrence.getTime() + duration).toISOString();
        }
      }
    } catch {
      // malformed percent-encoding — fall back to base event times
    }
  }

  // A failed read must not pass for nobody having replied.
  let repliesFailed = false;

  // A date edited on its own has its own row and page, which hold its times;
  // its replies stay on the series under its series day. Matched by series
  // day in the church's zone; the order only picks which of two edited rows
  // on one day opens. A series link with no date shows the first date, which
  // may be edited too.
  if (event.recurrence_frequency && !event.series_id) {
    const day = dayKey(displayStartTime, timeZone);
    const { data: edited, error: editedError } = await supabase
      .from("events")
      .select("id, series_occurrence_date")
      .eq("series_id", event.id)
      .eq("group_id", group.id)
      .eq("is_cancelled", false)
      .order("created_at")
      .order("id");
    const match = (edited ?? []).find(
      (e) => e.series_occurrence_date && dayKey(e.series_occurrence_date, timeZone) === day,
    );
    if (match) redirect(groupPath(group.id, `/calendar/${match.id}`));
    if (editedError) {
      logError("Failed to load the series' edited dates", editedError, { ids: { event: id } });
      repliesFailed = event.is_rsvp_enabled;
    }
  }

  // Meeting fields and what a Going answer is asked for live on the series
  // anchor; exception rows inherit them.
  let meetingSource: MeetingFields = event;
  let settings: HeadCountSettings = event;
  if (event.series_id) {
    const { data: anchor, error: anchorError } = await supabase
      .from("events")
      .select(
        "meeting_url, meeting_id, meeting_passcode, meeting_show_on_dashboard, meeting_lead_minutes, ask_head_counts, allow_others, others_limit, ask_childcare"
      )
      .eq("id", event.series_id)
      .eq("group_id", group.id)
      .maybeSingle();
    if (anchorError) logError("Failed to load the date's series", anchorError, { ids: { event: id } });
    if (anchor) {
      meetingSource = anchor;
      settings = anchor;
    } else {
      // Unknown, not off: an answer would save without what the event asks.
      repliesFailed = event.is_rsvp_enabled;
    }
  }

  const [access, hosts] = await Promise.all([getEventAccess(group, event.id), getEventHosts(group, event)]);
  const canManage = access !== "failed" && access.canManage;

  // Replies and Who's coming are for the date shown. One read holds every
  // row that can answer it; repliesForDate() keeps one per person.
  const key = replyKey({ ...event, start_time: displayStartTime }, timeZone);
  const takesReplies = event.is_rsvp_enabled && !!user && replyOpen(new Date(), displayStartTime, displayEndTime);
  // Who the member can answer for, themselves included, and what each has answered.
  let household: HouseholdPerson[] = [];
  let householdStatuses: HeldStatuses = {};
  let attendees: Attendee[] = [];
  let ownCounts: AnswerCounts = NO_COUNTS;
  let kidIds: string[] = [];
  let totals: HeadCountTotals | null = null;
  let countRows: CountsRow[] = [];
  if (event.is_rsvp_enabled) {
    const [
      { data: rsvpsRaw, error: rsvpsError },
      { data: householdRead, error: householdError },
      { data: totalsRead, error: totalsError },
      { data: countsRead, error: countsError },
    ] = await Promise.all([
      supabase.from("rsvps").select("event_id, user_id, status, occurrence_date").or(replyDateFilter(key)),
      takesReplies
        ? supabase.rpc("my_household_profile_ids", { _group_id: group.id })
        : { data: [], error: null },
      settings.ask_head_counts
        ? supabase.rpc("event_head_count_totals", { _event_id: key.eventId, _occurrence_date: key.date })
        : { data: [], error: null },
      // Row security returns a member's own household's set, and every set to a host.
      settings.ask_head_counts
        ? supabase
            .from("event_answer_counts")
            .select(COUNTS_COLUMNS)
            .eq("event_id", key.eventId)
            .eq("occurrence_date", key.date)
        : { data: [], error: null },
    ]);
    const householdIds: string[] = householdRead ?? [];
    if (rsvpsError) logError("Failed to load the event's replies", rsvpsError, { ids: { event: id } });
    if (householdError) logError("Failed to load who a reply can be for", householdError, { ids: { event: id } });
    if (totalsError) logError("Failed to load the event's head count", totalsError, { ids: { event: id } });
    if (countsError) logError("Failed to load the event's answer counts", countsError, { ids: { event: id } });

    const forDate = repliesForDate(rsvpsRaw ?? [], key);
    const coming = [...forDate.values()].filter((r) => r.status === "yes" || r.status === "maybe");
    const named = [...new Set([...coming.map((r) => r.user_id), ...householdIds])];
    const { data: people, error: peopleError } = named.length
      ? await supabase
          .from("profiles")
          .select("id, first_name, last_name, preferred_name, suffix, avatar_url, family_id, relationship")
          .in("id", named)
      : { data: [], error: null };
    if (peopleError) logError("Failed to load the names on the event's replies", peopleError, { ids: { event: id } });
    if (rsvpsError || householdError || totalsError || countsError || peopleError) repliesFailed = true;
    const byId = new Map((people ?? []).map((p) => [p.id, p]));
    household = householdIds.map((personId) => {
      const p = byId.get(personId);
      return {
        id: personId,
        first_name: p?.first_name ?? null,
        last_name: p?.last_name ?? null,
        preferred_name: p?.preferred_name ?? null,
        suffix: p?.suffix ?? null,
      };
    });
    householdStatuses = Object.fromEntries(
      householdIds.map((personId) => [personId, (forDate.get(personId)?.status as RsvpStatus | undefined) ?? null]),
    );
    attendees = coming.map((r) => {
      const p = byId.get(r.user_id);
      return {
        id: r.user_id,
        first_name: p?.first_name ?? null,
        last_name: p?.last_name ?? null,
        preferred_name: p?.preferred_name ?? null,
        suffix: p?.suffix ?? null,
        avatar_url: p?.avatar_url ?? null,
        family_id: p?.family_id ?? null,
        status: r.status as Attendee["status"],
      };
    });

    totals = totalsRead?.[0] ?? null;
    const isKid = (personId: string) => byId.get(personId)?.relationship === "child";
    kidIds = householdIds.filter(isKid);
    ownCounts = (user && countsFor(countsRead ?? [], user.id, byId.get(user.id)?.family_id ?? null)) ?? NO_COUNTS;
    countRows = householdEntries(attendees.filter((a) => a.status === "yes"), countsRead ?? []).flatMap(({ people, counts }) =>
      counts ? [{ ...counts, ...shownCounts(counts, settings, people.filter((p) => isKid(p.id)).length) }] : [],
    );

    // Private buckets: exchange stored avatar URLs for signed URLs
    // before they reach AttendeeStrip's renders.
    const signedAvatars = await mintSignedUrls(attendees.map((a) => a.avatar_url));
    attendees = attendees.map((a, i) => ({ ...a, avatar_url: signedAvatars[i] }));
  }

  let meeting: MeetingFields | null = null;
  if (hasMeeting(meetingSource)) meeting = meetingSource;

  // Recordings link for the ended state — only when there's a library to point to
  let hasLectures = false;
  if (meeting) {
    const { count } = await supabase
      .from("lectures")
      .select("id", { count: "exact", head: true })
      .eq("group_id", group.id);
    hasLectures = (count ?? 0) > 0;
  }

  // Short date for meta strip
  const shortDate = formatInZone(displayStartTime, timeZone, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const shortYear = formatInZone(displayStartTime, timeZone, { year: "numeric" });
  const startLabel = formatEventTime(displayStartTime, timeZone);
  const endLabel = displayEndTime ? formatEventTime(displayEndTime, timeZone) : null;

  // Build the edit URL — include the occurrence param for recurring series so the
  // edit page knows which occurrence is being modified.
  const editHref = groupPath(
    group.id,
    occurrence && event.recurrence_frequency && !event.series_id
      ? `/calendar/${id}/edit?occurrence=${encodeURIComponent(occurrence)}`
      : `/calendar/${id}/edit`
  );

  // Upcoming pill: whole calendar days until the event, by the org's calendar.
  const diffMs =
    Date.parse(dayKey(displayStartTime, timeZone)) - Date.parse(dayKey(new Date().toISOString(), timeZone));
  const diffDays = Math.round(diffMs / 86400000);
  let upcomingLabel: string | null = null;
  if (diffDays === 0) upcomingLabel = "Today";
  else if (diffDays === 1) upcomingLabel = "Tomorrow";
  else if (diffDays > 1 && diffDays <= 7) upcomingLabel = `In ${diffDays} days`;

  const recordingsHref = hasLectures ? lecturesHref : null;
  const joinBlock = meeting && (
    <JoinMeetingBlock
      meetingUrl={meeting.meeting_url}
      meetingId={meeting.meeting_id}
      passcode={meeting.meeting_passcode}
      startTime={displayStartTime}
      endTime={displayEndTime}
      leadMinutes={meeting.meeting_lead_minutes}
      timeZone={timeZone}
      recordingsHref={recordingsHref}
    />
  );
  const showRsvp = takesReplies && !repliesFailed;

  return (
    <PageContainer size="wide">
      <PageHeader
        title={event.title}
        subtitle={group.name}
        backHref={groupPath(group.id, "/calendar")}
        backLabel="Back to Calendar"
        actions={
          canManage && (
            <Button variant="outline" nativeButton={false} render={<Link href={editHref} />}>
              <Pencil aria-hidden="true" />
              Edit event
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 items-start gap-10 md:grid-cols-[1.5fr_1fr] md:gap-12">
        <div>
          {upcomingLabel && (
            <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-brand-bg-light px-3 py-1.5">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent" />
              <span className="font-sans text-base font-bold text-brand-accent-text">
                {diffDays <= 1 ? upcomingLabel : `This week · ${upcomingLabel.toLowerCase()}`}
              </span>
            </div>
          )}

          <div
            className={`grid grid-cols-1 gap-6 border-t border-b border-border py-5 sm:grid-cols-2 ${
              event.location ? "lg:grid-cols-3" : ""
            }`}
          >
            <MetaCell label="Date" value={shortDate} sub={shortYear} />
            <MetaCell label="Time" value={startLabel} sub={endLabel ? `Until ${endLabel}` : null} />
            {event.location && <MetaCell label="Where" value={event.location} sub={null} />}
          </div>

          {event.description && (
            <div className="mt-8">
              <div className="mb-4 flex items-center gap-3">
                <div aria-hidden="true" className="h-px w-6 bg-brand-accent" />
                <h2 className="font-sans text-base font-bold uppercase tracking-[2px] text-brand-accent-text">
                  About this event
                </h2>
              </div>
              <p className="max-w-[620px] whitespace-pre-line font-serif text-[22px] font-normal leading-[1.5] tracking-tight text-foreground">
                {event.description}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 md:sticky md:top-6">
          {(showRsvp || joinBlock) && (
            <div className="rounded-2xl bg-primary p-6 text-primary-foreground shadow-lg">
              {showRsvp && (
                <>
                  <h2 className="mb-4 font-serif text-2xl font-medium leading-snug">Are you going?</h2>
                  {/* Keyed by the date: moving to another one opens with only the member chosen. */}
                  <EventAnswer
                    key={`${key.eventId}:${key.date}`}
                    eventId={key.eventId}
                    occurrenceDate={key.date}
                    userId={user.id}
                    people={household}
                    statuses={householdStatuses}
                    settings={settings}
                    counts={ownCounts}
                    kidIds={kidIds}
                  />
                </>
              )}
              {joinBlock && <div className={showRsvp ? "mt-4" : ""}>{joinBlock}</div>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <AddToCalendarButton
              instance={`event-detail-${event.id}`}
              eventTitle={event.title}
              startTime={displayStartTime}
              endTime={displayEndTime}
              location={event.location}
              description={notesWithMeeting(event.description, meeting)}
              timeZone={timeZone}
            />
            <SubscribeToEventButton eventId={event.id} />
          </div>

          {hosts ? <HostedBy hosts={orderedHosts(hosts)} /> : <ErrorState thing="the hosts" className="py-8" />}

          {repliesFailed && <ErrorState thing="the replies" className="py-8" />}

          {event.is_rsvp_enabled && !repliesFailed && attendees.length > 0 && (
            <div className="rounded-2xl border border-border bg-card p-6">
              <AttendeeStrip attendees={attendees} householdCounts={canManage ? countRows : null} totals={totals} />
            </div>
          )}

          {event.location && <EventMap location={event.location} />}
        </div>
      </div>
    </PageContainer>
  );
}
