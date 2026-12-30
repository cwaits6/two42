import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { mintSignedUrls } from "@/lib/storage/read";
import { AddToCalendarButton } from "@/components/events/AddToCalendarButton";
import { EventAnswer, type EveryDateProps } from "@/components/events/EventAnswer";
import { CoverPhoto } from "@/components/events/CoverPhoto";
import { EventMap } from "@/components/events/EventMap";
import { SubscribeToEventButton } from "@/components/events/SubscribeToEventButton";
import { AttendeeStrip } from "./_components/AttendeeStrip";
import { CancelledEvent } from "./_components/CancelledEvent";
import { NotesAndAnswers } from "./_components/NotesAndAnswers";
import { cn } from "@/lib/utils";
import { eventAreas } from "./eventAreas";
import { AnswerNotices } from "./_components/AnswerNotices";
import { GettingThere } from "./_components/GettingThere";
import { HostedBy } from "./_components/HostedBy";
import { HostMessages } from "./_components/HostMessages";
import { AttendeeListActions } from "./_components/AttendeeListActions";
import { SendMessage } from "./_components/SendMessage";
import { WhatsNeeded } from "./_components/WhatsNeeded";
import { HostNotes } from "./_components/HostNotes";
import { ChatEntry } from "@/components/messages/ChatEntry";
import { JoinMeetingBlock } from "@/components/events/JoinMeetingBlock";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { ErrorState } from "@/components/states/ErrorState";
import { hasMeeting, notesWithMeeting, type MeetingFields } from "@/lib/meetings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Copy, Pencil } from "lucide-react";
import { groupPath, isUuid } from "@/lib/groups/active";
import { can } from "@/lib/groups/permissions";
import { requireActiveGroup } from "@/lib/groups/server";
import type { Event, RsvpStatus } from "@/lib/types";
import { attendeeLists, type AttendeeList, type AttendeeLists, type AttendeePerson } from "@/lib/events/attendees";
import {
  NO_ASKS,
  NO_DETAILS,
  NO_HOST_DETAILS,
  type AnswerAsks,
  type HostDetails,
  type SavedDetails,
} from "@/lib/events/answerDetails";
import { CANCELLED_LABEL, dateState, isCancelledDate, isRemoved } from "@/lib/events/cancelled";
import { getCancelledEvents, getRemovals } from "@/lib/events/cancelledEvents";
import { COVER_COLUMNS, getCovers, type CoverRow } from "@/lib/events/coverPhotoReads";
import { locationKey } from "@/lib/events/locationLookup";
import { nextComingDate } from "@/lib/events/comingDates";
import { everyDateStatuses } from "@/lib/events/everyDate";
import { getEveryDateSaved } from "@/lib/events/everyDateReads";
import {
  ANSWER_PARAM,
  EVERY_DATE_ANSWER,
  QUESTION_COLUMNS,
  questionsFrom,
  withEveryDatePicked,
  withGoingPicked,
  type QuestionRow,
} from "@/lib/events/questions";
import { answerForLink, answerLink, FOR_PARAM, linkAnswer, linkPeople, REPLY_PARAM } from "@/lib/events/eventLink";
import type { HeldStatuses, HouseholdPerson } from "@/lib/events/householdReply";
import {
  COUNTS_COLUMNS,
  countsFor,
  NO_COUNTS,
  type AnswerCounts,
  type CountsRow,
  type HeadCountSettings,
  type HeadCountTotals,
} from "@/lib/events/headCounts";
import { isWaiting, REPLY_COLUMNS, replyDateFilter, replyKey, replyOpen, repliesForDate } from "@/lib/events/replies";
import { getSpotsRead } from "@/lib/events/eventSpots";
import {
  dateSpots,
  NO_DATE_SPOTS,
  NO_WAITING_LIST,
  waitingList,
  type DateSpots,
  type SpotSettings,
  type WaitingList,
} from "@/lib/events/spots";
import { byLastName, orderedHosts } from "@/lib/events/coHosts";
import { answersForDate, namedOutsideGroup } from "@/lib/events/hostLists";
import { getHostNotes } from "@/lib/events/hostNotesRead";
import { getAnswerNotices } from "@/lib/events/answerNoticesRead";
import { getEventAccess, getEventHosts } from "@/lib/events/hosts";
import { shownFields } from "@/lib/events/gettingThere";
import { getGettingThere } from "@/lib/events/gettingThereRead";
import { MESSAGE_PARAM, messageDate } from "@/lib/events/hostMessages";
import { getEventMessages, getMessagePlace } from "@/lib/events/hostMessagesRead";
import { MAKE_A_COPY } from "@/lib/events/copyEvent";
import { showsList } from "@/lib/events/items";
import { getEventItems } from "@/lib/events/itemsRead";
import { getEventChatOpen } from "@/lib/messages/web";
import { seriesDateOn } from "@/lib/events/seriesDate";
import { logError } from "@/lib/log";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { getOrgTimeZone } from "@/lib/time/orgZone";
import { dayKey, formatEventDate, formatEventTime, formatInZone } from "@/lib/time/zone";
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
    .select("title, is_cancelled, date_cancelled_at")
    .eq("id", id)
    .eq("group_id", groupId)
    .maybeSingle();

  const isDeleted = !!event?.is_cancelled && !event.date_cancelled_at;
  return pageTitle((!isDeleted && event?.title) || "Event", { groupId });
}

/**
 * The member's own latest Supper club food note, to start from. A host of a
 * supper, or whoever manages Supper club, reads other parties' notes too, so
 * this asks for their own parties only. A failed read leaves the field empty.
 */
async function supperFoodNote(supabase: Awaited<ReturnType<typeof createClient>>, eventId: string): Promise<string | null> {
  const { data: parties, error: partiesError } = await supabase.rpc("supper_my_party_ids");
  if (partiesError) logError("Failed to load the member's Supper club parties", partiesError, { ids: { event: eventId } });
  if (!parties?.length) return null;
  const { data: notes, error } = await supabase
    .from("supper_party_notes")
    .select("food_notes")
    .in("party_id", parties)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) logError("Failed to load the member's Supper club food note", error, { ids: { event: eventId } });
  return notes?.[0]?.food_notes ?? null;
}

const occurrenceHref = (groupId: string, eventId: string, start: string) =>
  groupPath(groupId, `/calendar/${eventId}?occurrence=${encodeURIComponent(start)}`);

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

/** Marks a saved date opened from its series' page, which shows the notes about the whole event too. */
const SERIES_PARAM = "series";
const fromSeriesPage = (href: string) => `${href}${href.includes("?") ? "&" : "?"}${SERIES_PARAM}=1`;

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ groupId: string; id: string }>;
  searchParams: Promise<{
    occurrence?: string;
    [ANSWER_PARAM]?: string;
    [REPLY_PARAM]?: string;
    [FOR_PARAM]?: string;
    [MESSAGE_PARAM]?: string;
    [SERIES_PARAM]?: string;
  }>;
}) {
  const { groupId, id } = await params;
  const group = await requireActiveGroup(groupId);
  const lecturesHref = groupPath(group.id, "/lectures");
  const {
    occurrence,
    [ANSWER_PARAM]: answer,
    [REPLY_PARAM]: reply,
    [FOR_PARAM]: askedFor,
    [MESSAGE_PARAM]: messageId,
    [SERIES_PARAM]: fromSeries,
  } = await searchParams;
  let linkReply = linkAnswer(reply);
  const linkFor = linkPeople(askedFor);
  const goingPicked = answer === "yes";
  const everyDatePicked = answer === EVERY_DATE_ANSWER;
  const supabase = await createClient();
  const timeZone = await getOrgTimeZone();

  // A message's date may have moved since its link was sent, or got a row of its own.
  if (typeof messageId === "string" && isUuid(messageId)) {
    const place = await getMessagePlace(messageId);
    if (place && !place.eventId) notFound();
    if (place) {
      const at = place.occurrence ? `?occurrence=${encodeURIComponent(new Date(place.occurrence).toISOString())}` : "";
      redirect(groupPath(group.id, `/calendar/${place.eventId}${at}`));
    }
  }

  // A cross-group id is not found, never a different status; so is a
  // deleted date of a repeating event.
  const { data: eventRaw } = await supabase
    .from("events")
    .select("*")
    .eq("id", id)
    .eq("group_id", group.id)
    .maybeSingle();

  if (!eventRaw) notFound();

  const event = eventRaw as Event;
  if (dateState(event, event.start_time) === "deleted") notFound();
  // This row goes when its date is restored, so the date is opened by its series, whose link lasts.
  if (event.cancel_placeholder && event.series_id) {
    redirect(occurrenceHref(group.id, event.series_id, event.start_time));
  }

  const user = await getOptionalUser();

  // Formatting helpers.
  // When viewing a specific occurrence of a recurring series, shift the displayed
  // start/end times to that occurrence's date while preserving the event duration.
  let displayStartTime = event.start_time;
  let displayEndTime = event.end_time;
  let dateAsked = false;
  // False for a repeating event's first date once that date is deleted; a cancelled one still takes messages.
  let dateHeld = true;

  if (occurrence && event.recurrence_frequency && !event.series_id) {
    try {
      const occurrenceISO = decodeURIComponent(occurrence);
      const parsedOccurrence = new Date(occurrenceISO);
      if (!isNaN(parsedOccurrence.getTime())) {
        displayStartTime = occurrenceISO;
        dateAsked = true;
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
  /** The row that holds this date's cancel, for a date that was never edited on its own. */
  let cancelledRow: Event | null = null;

  // A date edited on its own has its own row and page, which hold its times;
  // its replies stay on the series under its series day. Matched by series
  // day in the church's zone; the order puts a date that is on before a
  // cancelled one, and that before a deleted one. A series link with no date
  // shows the first date, which may be edited too, or once the whole event is
  // cancelled its next one, which can say so.
  if (event.recurrence_frequency && !event.series_id) {
    const day = dayKey(displayStartTime, timeZone);
    const { data: edited, error: editedError } = await fetchAll((from, to) =>
      supabase
        .from("events")
        .select("*")
        .eq("series_id", event.id)
        .eq("group_id", group.id)
        .order("is_cancelled")
        .order("date_cancelled_at", { nullsFirst: false })
        .order("created_at")
        .order("id")
        .range(from, to),
    );
    if (editedError) {
      logError("Failed to load the series' edited dates", editedError, { ids: { event: id } });
      // These rows say whether the date is on, so without them it can't be shown as on.
      return (
        <PageContainer size="wide">
          <PageHeader
            title={event.title}
            subtitle={group.name}
            backHref={groupPath(group.id, "/calendar")}
            backLabel="Back to Calendar"
          />
          <ErrorState thing="the event" />
        </PageContainer>
      );
    }
    const rows = (edited ?? []) as Event[];
    // The page of a date saved on its own, with what the link picked.
    const savedDatePage = (rowId: string) => {
      const page = groupPath(group.id, `/calendar/${rowId}`);
      const replied = linkReply ? answerLink(page, linkReply) : page;
      const href = linkFor.length > 0 ? answerForLink(replied, linkFor) : replied;
      const picked = goingPicked ? withGoingPicked(href) : everyDatePicked ? withEveryDatePicked(href) : href;
      return dateAsked ? picked : fromSeriesPage(picked);
    };
    if (!occurrence && event.event_cancelled_at) {
      const next = nextComingDate([event, ...rows], timeZone);
      if (next) redirect(next.series_id ? fromSeriesPage(groupPath(group.id, `/calendar/${next.id}`)) : occurrenceHref(group.id, event.id, next.start_time));
    }
    const match = rows.find((e) => e.series_occurrence_date && dayKey(e.series_occurrence_date, timeZone) === day);
    if (match?.cancel_placeholder) {
      cancelledRow = match;
      displayStartTime = match.start_time;
      displayEndTime = match.end_time;
    } else if (match && dateState(match, match.start_time) === "deleted") {
      if (dateAsked) notFound();
      // The event's own page still opens when its first date is deleted, but a link must not answer that date.
      linkReply = null;
      dateHeld = false;
    } else if (match) {
      redirect(savedDatePage(match.id));
    }
    if (!match) {
      const date = seriesDateOn(event, displayStartTime, timeZone);
      if (date) {
        // A link keeps the time it was made with; the event may have moved since.
        displayStartTime = date.start_time;
        displayEndTime = date.end_time;
      } else {
        // An older link to a date saved on its own, which kept its day when the event moved to others.
        const stayed = dateAsked && rows.find((e) => e.series_home_date === day && dateState(e, e.start_time) !== "deleted");
        if (stayed) redirect(savedDatePage(stayed.id));
        if (dateAsked) notFound();
        linkReply = null;
        dateHeld = false;
      }
    }
  }

  const state = dateState(
    cancelledRow ? { ...event, is_cancelled: true, date_cancelled_at: cancelledRow.date_cancelled_at } : event,
    displayStartTime,
  );
  const isCancelled = isCancelledDate(state);

  const key = replyKey({ ...event, start_time: displayStartTime }, timeZone);

  // The event row came through RLS, so its org_id is the caller's own.
  const [access, hosts, there, inChat, removals, restorable, hostNotes, items] = await Promise.all([
    getEventAccess(group, event.id),
    getEventHosts(group, event),
    getGettingThere(group, event, key),
    getEventChatOpen(supabase, eventRaw.org_id, event.id),
    isCancelled ? getRemovals() : [],
    isCancelled ? getCancelledEvents(group.id) : [],
    getHostNotes(supabase, key, !dateAsked && (!!event.recurrence_frequency || (!!fromSeries && !!event.series_id))),
    // Not with the replies: an event that asks for no RSVPs has a list too.
    user ? getEventItems(key.eventId, key.date) : null,
  ]);
  const canManage = access !== "failed" && access.canManage;
  const answerNotices = canManage && user ? await getAnswerNotices(event, user.id, timeZone) : null;

  // A date saved on its own shows its event's photo.
  let coverSource: CoverRow = event;

  // The meeting, whether the group sees who's coming and what a Going answer is
  // asked for live on the series; a moved date's own row holds none of them.
  let meetingSource: MeetingFields = event;
  let settings: HeadCountSettings = event;
  let spotSettings: SpotSettings & Pick<Event, "id" | "is_rsvp_enabled"> = event;
  let showNames = event.show_attendee_list;
  let asksFoodNeeds = event.ask_food_needs;
  // Every date is answered for the series, so the series must ask for RSVPs too.
  // While the whole event is cancelled it takes none, on a date that had started too.
  let answersEveryDate = !!event.recurrence_frequency && event.is_rsvp_enabled && !event.event_cancelled_at;
  if (event.series_id) {
    const { data: series, error: seriesError } = await supabase
      .from("events")
      .select(
        `meeting_url, meeting_id, meeting_passcode, meeting_show_on_dashboard, meeting_lead_minutes, show_attendee_list, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, spot_limit, reply_by, recurrence_frequency, is_rsvp_enabled, ${COVER_COLUMNS}`
      )
      .eq("id", event.series_id)
      .eq("group_id", group.id)
      .maybeSingle();
    if (series) {
      coverSource = { ...series, id: event.series_id, series_id: null };
      meetingSource = series;
      settings = series;
      spotSettings = { ...series, id: event.series_id, is_rsvp_enabled: event.is_rsvp_enabled };
      showNames = series.show_attendee_list;
      asksFoodNeeds = series.ask_food_needs;
      answersEveryDate = !!series.recurrence_frequency && series.is_rsvp_enabled && !event.event_cancelled_at;
    } else {
      logError("Failed to load the date's series", seriesError ?? { code: "no_rows" }, { ids: { event: id } });
      repliesFailed = event.is_rsvp_enabled;
    }
  }
  const meeting: MeetingFields | null = hasMeeting(meetingSource) ? meetingSource : null;

  // Replies and Who's coming are for the date shown. One read holds every
  // row that can answer it; repliesForDate() keeps one per person.
  const now = new Date();
  const messages = user ? await getEventMessages(event.id, key.date, canManage) : null;
  const hasMessages = !!messages && (messages.failed || messages.rows.length > 0);
  const takesReplies = event.is_rsvp_enabled && !!user && !isCancelled && replyOpen(now, displayStartTime, displayEndTime);
  // Who the member can answer for, themselves included, and what each has answered.
  let household: HouseholdPerson[] = [];
  let householdStatuses: HeldStatuses = {};
  let lists: AttendeeLists | null = null;
  const view = canManage ? "host" : showNames ? "names" : "counts";
  let ownCounts: AnswerCounts = NO_COUNTS;
  let kidIds: string[] = [];
  let totals: HeadCountTotals | null = null;
  let householdCounts: CountsRow[] = [];
  let asks: AnswerAsks = NO_ASKS;
  let ownDetails: SavedDetails = NO_DETAILS;
  let hostDetails: HostDetails = NO_HOST_DETAILS;
  let prefill: string | null = null;
  // Everyone the host lists can name, for what each said.
  let namedPeople: AttendeePerson[] = [];
  let spots: DateSpots = NO_DATE_SPOTS;
  let waitingIds: string[] = [];
  let fromSeriesIds: string[] = [];
  let everyDate: EveryDateProps | null = null;
  let waiting: WaitingList<AttendeePerson> = NO_WAITING_LIST;
  if (event.is_rsvp_enabled) {
    const asksCounts = settings.ask_head_counts;
    const date = { _event_id: key.eventId, _occurrence_date: key.date };
    const isHost = view === "host";
    // What was said matters to someone who can answer, and to a host.
    const readsDetails = takesReplies || isHost;
    const none = { data: [] as never[], error: null };
    const [
      [replyRead, householdRead, membersRead, countsRead, totalsRead, ownSetsRead, hostSetsRead],
      [questionsRead, notesRead, shortRead, choicesRead, foodRead, ownOthersRead],
      [choiceTotalsRead, foodListRead, othersRead],
      spotsRead,
      everyDateSaved,
    ] = await Promise.all([Promise.all([
      fetchAll((from, to) =>
        supabase
          .from("rsvps")
          .select(REPLY_COLUMNS)
          .or(replyDateFilter(key))
          .order("id")
          .range(from, to),
      ),
      takesReplies
        ? supabase.rpc("my_household_profile_ids", { _group_id: group.id })
        : { data: [], error: null },
      // Names hidden members too, which their profiles don't to the rest of the group.
      fetchAll((from, to) =>
        supabase.rpc("event_group_people", { _event_id: event.id }).order("id").range(from, to),
      ),
      view === "counts"
        ? supabase.rpc("event_reply_counts", { _event_id: key.eventId, _date: key.date }).maybeSingle()
        : { data: null, error: null },
      asksCounts
        ? supabase.rpc("event_head_count_totals", { _event_id: key.eventId, _occurrence_date: key.date })
        : { data: [], error: null },
      asksCounts && takesReplies
        ? supabase
            .from("event_answer_counts")
            .select(COUNTS_COLUMNS)
            .eq("event_id", key.eventId)
            .eq("occurrence_date", key.date)
        : { data: [], error: null },
      // The rows above are the viewer's own household's only, for a host too.
      asksCounts && isHost
        ? fetchAll((from, to) =>
            supabase
              .rpc("event_attendee_counts", { _event_id: key.eventId, _occurrence_date: key.date })
              .order("family_id")
              .order("profile_id")
              .range(from, to),
          )
        : { data: [], error: null },
    ]), Promise.all([
      readsDetails
        ? supabase.from("event_questions").select(QUESTION_COLUMNS).eq("event_id", key.eventId).order("position")
        : none,
      // Row security returns the viewer's own rows, or every row to a host.
      readsDetails
        ? fetchAll((from, to) =>
            supabase
              .from("event_answer_notes")
              .select("profile_id, note")
              .eq("event_id", key.eventId)
              .eq("occurrence_date", key.date)
              .order("id")
              .range(from, to),
          )
        : none,
      readsDetails
        ? fetchAll((from, to) =>
            supabase
              .from("event_short_answers")
              .select("profile_id, question_id, answer")
              .eq("event_id", key.eventId)
              .eq("occurrence_date", key.date)
              .order("id")
              .range(from, to),
          )
        : none,
      readsDetails
        ? fetchAll((from, to) =>
            supabase
              .from("event_choice_answers")
              .select("profile_id, question_id, choice_id")
              .eq("event_id", key.eventId)
              .eq("occurrence_date", key.date)
              .order("id")
              .range(from, to),
          )
        : none,
      readsDetails
        ? fetchAll((from, to) =>
            supabase
              .from("event_answer_food_needs")
              .select("profile_id, food_needs")
              .eq("event_id", key.eventId)
              .eq("occurrence_date", key.date)
              .order("id")
              .range(from, to),
          )
        : none,
      // The viewer's own household's only, for a host too.
      asksCounts && takesReplies
        ? supabase
            .from("event_others_choices")
            .select("choice_id, people, event_answer_counts!inner(event_id, occurrence_date)")
            .eq("event_answer_counts.event_id", key.eventId)
            .eq("event_answer_counts.occurrence_date", key.date)
        : none,
    ]), Promise.all([
      isHost ? supabase.rpc("event_choice_totals", date) : none,
      isHost && asksFoodNeeds
        ? fetchAll<HostDetails["foodNeeds"][number], { code: string }>((from, to) =>
            supabase.rpc("event_food_needs", date).order("profile_id").range(from, to),
          )
        : none,
      asksCounts && isHost
        ? fetchAll<HostDetails["others"][number], { code: string }>((from, to) =>
            supabase.rpc("event_attendee_choices", date).order("family_id").order("profile_id").order("choice_id").range(from, to),
          )
        : none,
    ]), getSpotsRead([{ ...spotSettings, series_id: null }], {
      from: key.date,
      to: key.date,
      now,
      isHost: () => canManage,
    }), takesReplies && answersEveryDate ? getEveryDateSaved(key.eventId, user.id) : undefined]);
    if (everyDateSaved === null) repliesFailed = true;
    const detailReads = [
      questionsRead, notesRead, shortRead, choicesRead, foodRead, ownOthersRead, choiceTotalsRead, foodListRead, othersRead,
    ];
    for (const { error } of detailReads) {
      if (error) logError("Failed to load what people said with their replies", error, { ids: { event: id } });
    }
    if (replyRead.error) logError("Failed to load the event's replies", replyRead.error, { ids: { event: id } });
    if (householdRead.error) {
      logError("Failed to load who a reply can be for", householdRead.error, { ids: { event: id } });
    }
    if (membersRead.error) {
      logError("Failed to load the names on the event's replies", membersRead.error, { ids: { event: id } });
    }
    if (countsRead.error) logError("Failed to load the event's reply counts", countsRead.error, { ids: { event: id } });
    if (totalsRead.error) logError("Failed to load the event's head count", totalsRead.error, { ids: { event: id } });
    if (ownSetsRead.error) {
      logError("Failed to load the household's own counts", ownSetsRead.error, { ids: { event: id } });
    }
    if (hostSetsRead.error) {
      logError("Failed to load the households' counts", hostSetsRead.error, { ids: { event: id } });
    }

    const members = (membersRead.data ?? []) as AttendeePerson[];
    const counts = countsRead.data as { going: number; maybe: number } | null;
    const byId = new Map(members.map((p) => [p.id, p]));
    const forDate = repliesForDate(replyRead.data ?? [], key);

    // Someone who answered and has left the group since is named only to a
    // viewer who can read their profile.
    const wrote = isHost ? [...(notesRead.data ?? []), ...(shortRead.data ?? [])].map((row) => row.profile_id) : [];
    const leftIds =
      membersRead.error || view === "counts"
        ? []
        : [...new Set([...forDate.keys(), ...wrote])].filter((p) => !byId.has(p));
    const { data: left, error: leftError } = leftIds.length
      ? await supabase
          .from("profiles")
          .select("id, first_name, last_name, preferred_name, suffix, avatar_url, family_id, is_unlisted")
          .in("id", leftIds)
      : { data: [], error: null };
    if (leftError) logError("Failed to load the names of people who left", leftError, { ids: { event: id } });

    const householdIds: string[] = householdRead.data ?? [];
    // From their own profiles: event_group_people() leaves out a hidden
    // person's household, the viewer's own included.
    const { data: kin, error: kinError } =
      householdIds.length
        ? await supabase.from("profiles").select("id, family_id, relationship").in("id", householdIds)
        : { data: [], error: null };
    if (kinError) logError("Failed to load the household's people", kinError, { ids: { event: id } });

    if (
      [replyRead, householdRead, membersRead, countsRead, totalsRead, ownSetsRead, hostSetsRead, ...detailReads].some(
        (read) => read.error,
      ) ||
      leftError ||
      kinError
    ) {
      repliesFailed = true;
    }

    totals = totalsRead.data?.[0] ?? null;
    householdCounts = (hostSetsRead.data ?? []) as CountsRow[];
    kidIds = (kin ?? []).filter((p) => p.relationship === "child").map((p) => p.id);
    if (user) {
      const familyId = (kin ?? []).find((p) => p.id === user.id)?.family_id ?? null;
      ownCounts = countsFor(ownSetsRead.data ?? [], user.id, familyId) ?? NO_COUNTS;
      if (everyDateSaved) {
        everyDate = {
          statuses: everyDateStatuses(everyDateSaved.answers, key.eventId),
          counts: countsFor(everyDateSaved.counts, user.id, familyId) ?? NO_COUNTS,
          details: everyDateSaved.details,
          prefill: null,
          goingPicked: everyDatePicked,
          timeZone,
        };
      }
    }

    asks = { questions: questionsFrom((questionsRead.data ?? []) as QuestionRow[]), foodNeeds: asksFoodNeeds };
    if (user && takesReplies) {
      // Never another person's rows, which a host reads too: this form shows
      // someone answering for others only what they said themselves.
      const own = <Row extends { profile_id: string }>(rows: readonly Row[] | null) =>
        (rows ?? []).filter((row) => row.profile_id === user.id);
      const [foodNeeds] = own(foodRead.data);
      ownDetails = {
        note: own(notesRead.data)[0]?.note ?? "",
        shortAnswers: Object.fromEntries(own(shortRead.data).map((a) => [a.question_id, a.answer])),
        foodNeeds: foodNeeds ? (foodNeeds.food_needs ?? "") : null,
        choices: Object.fromEntries(own(choicesRead.data).map((a) => [a.question_id, a.choice_id])),
        others: Object.fromEntries((ownOthersRead.data ?? []).map((o) => [o.choice_id, o.people])),
      };
      const everyNeedsPrefill = !!everyDate && everyDate.details.foodNeeds === null;
      if (asksFoodNeeds && (!foodNeeds || everyNeedsPrefill)) {
        const note = await supperFoodNote(supabase, id);
        if (!foodNeeds) prefill = note;
        if (everyDate && everyNeedsPrefill) everyDate = { ...everyDate, prefill: note };
      }
    }
    if (isHost) {
      hostDetails = {
        notes: notesRead.data ?? [],
        shortAnswers: shortRead.data ?? [],
        choices: choicesRead.data ?? [],
        foodNeeds: foodListRead.data ?? [],
        totals: choiceTotalsRead.data ?? [],
        others: othersRead.data ?? [],
      };
    }

    spots = dateSpots(spotSettings, key, spotsRead, { now, timeZone });
    waitingIds = householdIds.filter((personId) => isWaiting(forDate.get(personId)));
    // With a limit, only a date's own row says whether a person has a spot.
    const everyStatuses = spotSettings.spot_limit == null ? everyDate?.statuses : undefined;
    const answers = answersForDate(forDate, key, householdIds, everyStatuses);
    fromSeriesIds = householdIds.filter((personId) => answers.get(personId)?.from_series);
    // Going by an every-date answer on a date with no rows yet, which the database's counts leave out.
    const unfilledGoing = [...answers].filter(([id, row]) => row.status === "yes" && !forDate.has(id)).length;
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
      householdIds.map((personId) => [personId, (answers.get(personId)?.status as RsvpStatus | undefined) ?? null]),
    );

    if (view === "counts") {
      const none = { count: 0, people: [] };
      lists = {
        going: { count: (counts?.going ?? 0) + unfilledGoing, people: [] },
        maybe: { count: counts?.maybe ?? 0, people: [] },
        no: none,
        noReply: none,
      };
      const size = spotsRead.spots?.[0]?.waiting ?? 0;
      waiting = { size, entries: [] };
    } else {
      const others = namedOutsideGroup(left ?? []);
      namedPeople = [...members, ...others];
      const all = attendeeLists(answers, members, others);
      const shown = view === "host" ? all : { ...all, no: { count: 0, people: [] }, noReply: { count: 0, people: [] } };
      // Private buckets: exchange stored avatar URLs for signed URLs before
      // they reach AttendeeStrip's renders.
      const listed = waitingList(forDate, [...namedPeople].sort(byLastName), householdCounts);
      const people = [
        ...Object.values(shown).flatMap((list) => list.people),
        ...listed.entries.flatMap((entry) => entry.people),
      ];
      const photos = await mintSignedUrls(people.map((p) => p.avatar_url));
      const photoOf = new Map(people.map((p, i) => [p.id, photos[i]]));
      const withPhotos = (held: AttendeePerson[]) => held.map((p) => ({ ...p, avatar_url: photoOf.get(p.id) ?? null }));
      const signed = (list: AttendeeList): AttendeeList => ({ count: list.count, people: withPhotos(list.people) });
      waiting = { size: listed.size, entries: listed.entries.map((entry) => ({ ...entry, people: withPhotos(entry.people) })) };
      lists = {
        going: signed(shown.going),
        maybe: signed(shown.maybe),
        no: signed(shown.no),
        noReply: signed(shown.noReply),
      };
    }
  }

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

  // A repeating event is copied as the date shown here has it.
  const copyDate = event.recurrence_frequency && !event.series_id ? `&occurrence=${encodeURIComponent(displayStartTime)}` : "";
  const copyHref = groupPath(group.id, `/calendar/new?copy=${event.id}${copyDate}`);
  const canEdit = canManage && !isCancelled && !event.event_cancelled_at;
  const canCopy = can(group, "calendar") && dateHeld;

  // Upcoming pill: whole calendar days until the event, by the org's calendar.
  const diffMs =
    Date.parse(dayKey(displayStartTime, timeZone)) - Date.parse(dayKey(new Date().toISOString(), timeZone));
  const diffDays = Math.round(diffMs / 86400000);
  let upcomingLabel: string | null = null;
  if (isCancelled) upcomingLabel = null;
  else if (diffDays === 0) upcomingLabel = "Today";
  else if (diffDays === 1) upcomingLabel = "Tomorrow";
  else if (diffDays > 1 && diffDays <= 7) upcomingLabel = `In ${diffDays} days`;

  const recordingsHref = hasLectures ? lecturesHref : null;
  const joinBlock = meeting && !isCancelled && (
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

  const repeats = !!event.series_id || !!event.recurrence_frequency;
  const target = state === "date_cancelled" ? "date" : repeats ? "series" : "event";
  const cancelledBlock = isCancelled && (
    <CancelledEvent
      subject={{ eventId: key.eventId, date: key.date, target }}
      // A list that couldn't be read leaves a host the action, and the database decides.
      canRestore={
        restorable === null
          ? canManage
          : restorable.some(
              (r) => r.event_id === key.eventId && (target === "date" ? r.occurrence_date === key.date && !r.is_every_date : true),
            )
      }
      deleting={
        access !== "failed" && access.canDelete
          ? {
              groupId: group.id,
              event,
              occurrenceISO: occurrence || cancelledRow ? displayStartTime : null,
              cancelledRowId: cancelledRow?.id ?? null,
              timeZone,
            }
          : null
      }
      isRemoved={isRemoved(removals, key, state)}
    />
  );

  // With the series' row unread there is nothing to show, and that is logged above.
  const covers = coverSource.series_id ? {} : await getCovers([coverSource], [group.id]);
  const cover = covers[coverSource.id];
  const isCard = cover?.shape === "card";

  const hostedBy = hosts ? orderedHosts(hosts) : [];
  const hasSide = inChat || !hosts || hostedBy.length > 0 || !!answerNotices;
  const hasReplies =
    repliesFailed || (!!lists && (view === "host" || lists.going.count + lists.maybe.count + waiting.size > 0));
  const hasThere = !!shownFields(there);
  const hasItems = items === "failed" || showsList(items);
  const hasWide = hasReplies || hasMessages || hasItems;
  // Without the server's Google key there is no map to ask for. The key itself stays here.
  const mapLocation = locationKey() ? event.location : null;
  const layout = eventAreas({
    photo: !!cover && !isCard,
    about: !!event.description,
    map: !!mapLocation,
    there: hasThere,
    side: hasSide,
    replies: hasWide,
  });
  const sendMessage = canManage && user && event.is_rsvp_enabled && dateHeld && (
    <SendMessage
      key={`${event.id}:${key.date}`}
      eventId={event.id}
      date={key.date}
      title={event.title}
      dateLabel={messageDate(displayStartTime, timeZone)}
      hasWaitingList={waiting.size > 0}
    />
  );

  // Beside Send a message, above the lists they copy; a page that couldn't read the replies has none.
  const hostActions = sendMessage && (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      {sendMessage}
      <AttendeeListActions key={`${event.id}:${key.date}`} groupId={group.id} eventId={event.id} date={key.date} />
    </div>
  );

  const details = (
    <>
      {upcomingLabel && (
        <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-brand-bg-light px-3 py-1.5">
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent" />
          <span className="font-sans text-base font-bold text-brand-accent-text">
            {diffDays <= 1 ? upcomingLabel : `This week · ${upcomingLabel.toLowerCase()}`}
          </span>
        </div>
      )}

      <div
        className={cn(
          "grid grid-cols-1 gap-6 border-t border-b border-border py-5 sm:grid-cols-2 md:grid-cols-1",
          // Beside a Card photo there is room for one column.
          !isCard && "@3xl:grid-cols-2",
          event.location && (isCard ? "max-md:@xl:grid-cols-3" : "max-md:@xl:grid-cols-3 @4xl:grid-cols-3"),
        )}
      >
        <MetaCell label="Date" value={shortDate} sub={shortYear} />
        <MetaCell label="Time" value={startLabel} sub={endLabel ? `Until ${endLabel}` : null} />
        {event.location && <MetaCell label="Where" value={event.location} sub={null} />}
      </div>
      <HostNotes notes={hostNotes} timeZone={timeZone} />
    </>
  );

  return (
    <PageContainer size="wide">
      <PageHeader
        title={
          isCancelled ? (
            <>
              {event.title}{" "}
              <Badge variant="destructive" className="align-middle font-sans text-base tracking-normal">
                {CANCELLED_LABEL}
              </Badge>
            </>
          ) : (
            event.title
          )
        }
        subtitle={group.name}
        backHref={groupPath(group.id, "/calendar")}
        backLabel="Back to Calendar"
        actions={
          (canEdit || canCopy) && (
            <>
              {canEdit && (
                <Button variant="outline" nativeButton={false} render={<Link href={editHref} />}>
                  <Pencil aria-hidden="true" />
                  Edit event
                </Button>
              )}
              {canCopy && (
                <Button variant="outline" nativeButton={false} render={<Link href={copyHref} />}>
                  <Copy aria-hidden="true" />
                  {MAKE_A_COPY}
                </Button>
              )}
            </>
          )
        }
      />

      {/* One set of parts in the order a phone shows them; a wide page places them by area. */}
      <div className="@container">
        <div
          style={layout}
          className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 md:gap-6 md:[grid-template-areas:var(--areas-two)] md:[grid-template-rows:var(--rows)] @3xl:grid-cols-[minmax(0,1fr)_6rem_15rem] @3xl:gap-8 @3xl:[grid-template-areas:var(--areas-three)]"
        >
          {cover && !isCard && (
            <CoverPhoto cover={cover} title={event.title} className="min-w-0 md:[grid-area:photo]" />
          )}

          {cover && isCard ? (
            <div className="flex min-w-0 flex-col gap-5 md:[grid-area:details] @3xl:flex-row @3xl:items-start @3xl:gap-8">
              <CoverPhoto cover={cover} title={event.title} className="shrink-0 @3xl:w-56" />
              <div className="min-w-0 flex-1">{details}</div>
            </div>
          ) : (
            <div className="min-w-0 md:[grid-area:details]">{details}</div>
          )}

          {event.description && (
            <div className="mt-4 min-w-0 md:mt-0 md:[grid-area:about]">
              <div className="mb-4 flex items-center gap-3">
                <div aria-hidden="true" className="h-px w-6 bg-brand-accent" />
                <h2 className="font-sans text-base font-bold uppercase tracking-[2px] text-brand-accent-text">
                  About this event
                </h2>
              </div>
              <p className="max-w-[620px] break-words whitespace-pre-line font-serif text-[22px] font-normal leading-[1.5] tracking-tight text-foreground">
                {event.description}
              </p>
            </div>
          )}

          {/* Before the answer, so a phone shows it directly above "Are you going?". */}
          {hasThere && (
            <div className="mt-2 min-w-0 md:mt-0 md:[grid-area:there]">
              <GettingThere there={there} />
            </div>
          )}

          <div className="mt-6 flex min-w-0 flex-col gap-4 md:mt-0 md:[grid-area:answer]">
            {cancelledBlock}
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
                      asks={asks}
                      details={ownDetails}
                      prefill={prefill}
                      goingPicked={goingPicked}
                      linkReply={linkReply}
                      linkFor={linkFor}
                      spots={spots}
                      waitingIds={waitingIds}
                      fromSeriesIds={fromSeriesIds}
                      everyDate={everyDate}
                    />
                  </>
                )}
                {joinBlock && <div className={showRsvp ? "mt-4" : ""}>{joinBlock}</div>}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!isCancelled && (
                <AddToCalendarButton
                  instance={`event-detail-${event.id}`}
                  eventTitle={event.title}
                  startTime={displayStartTime}
                  endTime={displayEndTime}
                  location={event.location}
                  description={notesWithMeeting(event.description, meeting)}
                  timeZone={timeZone}
                />
              )}
              <SubscribeToEventButton eventId={event.id} />
            </div>
          </div>

          {hasSide && (
            <div
              className={`flex min-w-0 flex-col gap-4 md:[grid-area:side] ${hasWide ? "" : "md:flex-row md:items-start md:*:flex-1"}`}
            >
              {inChat && <ChatEntry kind="event" id={event.id} className="sm:flex-col sm:items-stretch" />}
              {hosts ? <HostedBy hosts={hostedBy} /> : <ErrorState thing="the hosts" className="py-8" />}
              {answerNotices && <AnswerNotices key={event.id} eventId={event.id} initial={answerNotices} />}
            </div>
          )}

          {hasWide && (
            <div className="flex min-w-0 flex-col gap-4 md:[grid-area:replies]">
              {hasReplies && (lists && !repliesFailed ? (
                <div className="rounded-2xl border border-border bg-card p-6">
                  <AttendeeStrip lists={lists} waiting={waiting} view={view} householdCounts={householdCounts} totals={totals} questions={asks.questions} details={hostDetails} action={hostActions} />
                  {view === "host" && (
                    <NotesAndAnswers asks={asks} details={hostDetails} lists={lists} waiting={waiting} everyone={namedPeople} />
                  )}
                </div>
              ) : (
                <>
                  {sendMessage}
                  <ErrorState thing="the replies" className="py-8" />
                </>
              ))}
              {items && hasItems && (
                <WhatsNeeded
                  key={`${key.eventId}:${key.date}`}
                  list={items}
                  eventId={key.eventId}
                  date={key.date}
                  dateLabel={formatEventDate(displayStartTime, timeZone)}
                />
              )}
              {messages && hasMessages && <HostMessages messages={messages} timeZone={timeZone} />}
            </div>
          )}

          {mapLocation && (
            <div className="min-w-0 empty:hidden md:[grid-area:map]">
              <EventMap location={mapLocation} />
            </div>
          )}
        </div>
      </div>
    </PageContainer>
  );
}
