"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label, RequiredLegend } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { GoogleMapsScript } from "@/components/GoogleMapsScript";
import { EventTimeFields } from "@/components/events/EventTimeFields";
import { LocationInput } from "@/components/events/LocationInput";
import { MeetingFieldsSection, meetingFieldErrors, type MeetingFieldErrors } from "@/components/events/MeetingFieldsSection";
import { CoverPhotoField } from "@/components/events/CoverPhotoField";
import { CalendarSharingFields } from "@/components/events/CalendarSharingFields";
import { HeadCountFields } from "@/components/events/HeadCountFields";
import { QuestionsSection } from "@/components/events/QuestionsSection";
import { ReminderField } from "@/components/events/ReminderField";
import { SpotFields } from "@/components/events/SpotFields";
import { spotColumns, spotDraftOf, spotErrors } from "@/lib/events/spots";
import {
  COVER_REMOVE_FAILED,
  COVER_UPLOAD_FAILED,
  coverChange,
  coverDraftOf,
  coverOf,
  type CoverChange,
} from "@/lib/events/coverPhoto";
import { removeCoverPhoto, saveCoverDescription, saveCoverPhoto } from "@/lib/events/coverPhotoActions";
import { EventChatField } from "@/components/events/EventChatField";
import { chatColumn, chatShown } from "@/lib/events/chat";
import { ShowAttendeesField } from "@/components/events/ShowAttendeesField";
import { ShowAsHostField } from "@/components/events/ShowAsHostField";
import {
  eventSharing,
  hasOwnSharing,
  sharingColumns,
  SHARE_ALL,
  type CalendarSharing,
} from "@/lib/calendar/sharing";
import { TellChangeDialog } from "@/components/events/TellChangeDialog";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import { groupPath } from "@/lib/groups/active";
import { addHour, isValidEndTime } from "@/lib/time/datetimeLocal";
import { failureMessage } from "@/lib/errorCopy";
import type { HeadCountSettings } from "@/lib/events/headCounts";
import { CANCELLED_EDIT, cancelRefusal, dateState, isCancelledDate, STARTED_EDIT } from "@/lib/events/cancelled";
import { needsQuestion, resentFacts, SAVED_NOT_ALL_TOLD, sentFacts, type SentFacts, type Tell } from "@/lib/events/tell";
import { actAndTell, checkTell, saveDateOnly } from "@/lib/events/tellActions";
import { seriesHeldOn } from "@/lib/events/seriesDate";
import { occurrenceEndTime } from "@/lib/recurrence";
import { dayKey, formatEventDate, isoToLocalInput, localToUTCISO } from "@/lib/time/zone";
import { eventRootId, WHOLE_EVENT_LINE, type CoHost } from "@/lib/events/coHosts";
import { GETTING_THERE, gettingThereChange, type ContactPerson, type GettingThereValues } from "@/lib/events/gettingThere";
import { GettingThereFields } from "@/components/events/GettingThereFields";
import { draftAfterRead, draftOf, NO_GETTING_THERE_DRAFT, valuesOf } from "@/components/events/gettingThereDraft";
import {
  DELETE_QUESTION_FAILED,
  QUESTIONS_TITLE,
  questionArgs,
  questionErrors,
  questionsChanged,
  questionsStale,
  stillEmpty,
  type EventQuestion,
} from "@/lib/events/questions";
import { ErrorState } from "@/components/states/ErrorState";
import { logError } from "@/lib/log";
import type { Event } from "@/lib/types";
import { CoHostsSection } from "./CoHostsSection";
import { CancelEventActions, type CancelChoices } from "./CancelEventActions";
import { DeleteEventAction } from "./DeleteEventAction";
import { everyDateTimeChanges, oneDateTimes } from "./eventUpdate";

type EditScope = "all" | "this";

const SCOPE_ITEMS = [
  { value: "this", label: "This date only" },
  { value: "all", label: "Every date" },
];

/** A checked form, ready to save. */
interface Save {
  /** The day of the one date it is for; null saves the event, or a date already saved on its own. */
  date: string | null;
  change: Record<string, unknown>;
  asksQuestions: boolean;
  /** What to do with the cover photo, which belongs to the whole event. */
  cover: CoverChange<File>;
  /** Where to go once it is saved. */
  next: string;
}

type FieldErrors = MeetingFieldErrors & { end_time?: string; spot_limit?: string; reply_by?: string };

/** The start and end inputs as loaded: the occurrence's own when the form was opened for one date. */
function loadedTimes(event: Event, occurrenceISO: string | null, timeZone: string) {
  if (occurrenceISO) {
    const occurrenceEnd = occurrenceEndTime(event, occurrenceISO);
    return {
      start: isoToLocalInput(occurrenceISO, timeZone),
      end: occurrenceEnd ? isoToLocalInput(occurrenceEnd, timeZone) : "",
      startAt: occurrenceISO,
      endAt: occurrenceEnd,
    };
  }
  return {
    start: isoToLocalInput(event.start_time, timeZone),
    end: event.end_time ? isoToLocalInput(event.end_time, timeZone) : "",
    startAt: event.start_time,
    endAt: event.end_time,
  };
}

const isFuture = (iso: string) => Date.parse(iso) > Date.now();
const CHECK_VIOLATION = "23514";

export function EditEventForm({
  groupId,
  event,
  timeZone,
  groupSharing,
  groupRemindersOff,
  coHosts,
  showAsHost: storedShowAsHost,
  questions: storedQuestions,
  canDelete,
  cancelChoices,
  messagesOn,
  gettingThere: storedGettingThere,
  contactChoices,
  coverSrc = null,
}: {
  groupId: string;
  event: Event;
  /** The org's zone, resolved by the server; the form's times are its wall clock. */
  timeZone: string;
  /** What the group's calendar subscriptions share; null when it couldn't be loaded. */
  groupSharing: CalendarSharing | null;
  /** The group's leader turned event reminders off; false when the settings couldn't be loaded. */
  groupRemindersOff: boolean;
  /** The event's co-hosts; null when they couldn't be loaded, or for a moved date, which has none of its own. */
  coHosts: CoHost[] | null;
  /** Whether the viewer, who made the event, shows as a host; null for anyone else and for a moved date, who get no switch. */
  showAsHost: boolean | null;
  /** What the event asks and which of it is answered; null when it couldn't be loaded, or for a moved date. */
  questions: { asked: EventQuestion[]; answeredIds: string[] } | null;
  /** Whether the viewer deletes the event and changes its co-hosts; a co-host does neither. */
  canDelete: boolean;
  /** What of the event can still be cancelled; every host may. */
  cancelChoices: CancelChoices;
  /** Whether the church has Messages on; without it an event has no chat. */
  messagesOn: boolean;
  /** The whole event's parking, entrance, accessibility and contact, for one of its dates too; null when they couldn't be read. */
  gettingThere: GettingThereValues | null;
  /** The event's hosts, who can be its contact on the day; null when they couldn't be read. */
  contactChoices: ContactPerson[] | null;
  /** A signed link for the event's cover photo; null when it has none or the link couldn't be made. */
  coverSrc?: string | null;
}) {
  const eventId = event.id;
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  // Occurrence param is set when navigating from a specific recurring occurrence.
  const rawOccurrence = searchParams.get("occurrence");
  const occurrenceISO = rawOccurrence ? decodeURIComponent(rawOccurrence) : null;
  // The input values as loaded, to tell whether the leader changed a time.
  const [loaded] = useState(() => loadedTimes(event, occurrenceISO, timeZone));

  const [isRsvpEnabled, setIsRsvpEnabled] = useState(event.is_rsvp_enabled ?? true);
  const [showAttendees, setShowAttendees] = useState(event.show_attendee_list);
  // Held as loaded: a refresh must not make an untouched switch look changed and overwrite the stored choice.
  const [loadedShowAsHost] = useState(storedShowAsHost);
  const [showAsHost, setShowAsHost] = useState(loadedShowAsHost ?? true);
  const [chatOn, setChatOn] = useState(event.chat_enabled ?? false);
  const [headCounts, setHeadCounts] = useState<HeadCountSettings>({
    ask_head_counts: event.ask_head_counts ?? false,
    allow_others: event.allow_others ?? false,
    others_limit: event.others_limit ?? 1,
    ask_childcare: event.ask_childcare ?? false,
  });
  const [spots, setSpots] = useState(() => spotDraftOf(event, timeZone));
  const [loadedLocation] = useState(event.location ?? "");
  const [location, setLocation] = useState(loadedLocation);
  // What is stored, so a save writes only what differs from it. A write followed by a failed save of the event
  // has already changed it, and so has a co-host removed on this form, which a new read then brings.
  const [loadedGettingThere, setLoadedGettingThere] = useState(storedGettingThere);
  const [readGettingThere, setReadGettingThere] = useState(storedGettingThere);
  const [gettingThere, setGettingThere] = useState(() =>
    loadedGettingThere ? draftOf(loadedGettingThere) : NO_GETTING_THERE_DRAFT,
  );
  // The columns a failed save sent, which may be stored all the same.
  const [unsureThere, setUnsureThere] = useState<(keyof GettingThereValues)[]>([]);
  const [contactChosen, setContactChosen] = useState(false);
  if (storedGettingThere && storedGettingThere !== readGettingThere) {
    setReadGettingThere(storedGettingThere);
    setLoadedGettingThere(storedGettingThere);
    setGettingThere(draftAfterRead(gettingThere, loadedGettingThere, storedGettingThere, contactChosen));
  }
  const [loadedCover, setLoadedCover] = useState(() => coverOf(event));
  const [readCover, setReadCover] = useState(event);
  const [cover, setCover] = useState(() => coverDraftOf<File>(loadedCover));
  // A failed save may still have landed, so the next one sends the words even if they look unchanged.
  const [unsureCover, setUnsureCover] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  if (event !== readCover) {
    setReadCover(event);
    const stored = coverOf(event);
    if (cover.photo === "stored" && stored?.url !== loadedCover?.url) {
      // The words on the form are about a photo another host has changed or removed, so the form shows the event's present one.
      setCover(coverDraftOf<File>(stored));
      setUnsureCover(false);
      // An open question holds the save it was asked about, words included.
      setIsAsking(false);
    } else if (coverChange(cover, loadedCover).kind === "none") {
      setCover(coverDraftOf<File>(stored));
    }
    setLoadedCover(stored);
  }
  const [startTime, setStartTime] = useState(loaded.start);
  const [shownEnd] = useState(() => (isValidEndTime(loaded.start, loaded.end) ? loaded.end : addHour(loaded.start)));
  const [endTime, setEndTime] = useState(shownEnd);
  const [meetingUrl, setMeetingUrl] = useState(event.meeting_url ?? "");
  const [meetingId, setMeetingId] = useState(event.meeting_id ?? "");
  const [meetingPasscode, setMeetingPasscode] = useState(event.meeting_passcode ?? "");
  const [meetingShowOnDashboard, setMeetingShowOnDashboard] = useState(event.meeting_show_on_dashboard ?? true);
  const [meetingLeadMinutes, setMeetingLeadMinutes] = useState(String(event.meeting_lead_minutes ?? 15));
  const [ownSharing, setOwnSharing] = useState<CalendarSharing | null>(
    hasOwnSharing(event) ? eventSharing(groupSharing ?? SHARE_ALL, event) : null
  );
  // Written only once the leader changes the section: the switches fill any
  // column the event left to the group, and saving those would pin values
  // the event never chose.
  const [sharingTouched, setSharingTouched] = useState(false);
  const [reminderDays, setReminderDays] = useState(event.reminder_days_before);
  // Held here because the section unmounts while "This date only" is picked.
  const [changedCoHosts, setChangedCoHosts] = useState<CoHost[] | null>(null);
  // A newer read replaces the local list; a failed one leaves it in place.
  const [readCoHosts, setReadCoHosts] = useState(coHosts);
  if (coHosts && coHosts !== readCoHosts) {
    setReadCoHosts(coHosts);
    setChangedCoHosts(null);
  }
  const [questions, setQuestions] = useState<EventQuestion[]>(storedQuestions?.asked ?? []);
  // What `questions` started from, which a later read of the page may have moved past.
  const [startedFrom, setStartedFrom] = useState<readonly EventQuestion[]>(storedQuestions?.asked ?? []);
  // A failed save may still have landed, so the next one sends the questions even if they look unchanged.
  const [unsure, setUnsure] = useState(false);
  // The same for the event itself: a time or place a failed save sent may be stored all the same.
  const [sent, setSent] = useState<SentFacts>([]);
  // And for the maker's choice: once a failed save sent it, every later save sends the switch as it stands.
  const [hostSent, setHostSent] = useState(false);
  const [asksFoodNeeds, setAsksFoodNeeds] = useState(event.ask_food_needs ?? false);
  const [emptyQuestions, setEmptyQuestions] = useState<Record<string, string>>({});
  // A refused save means the questions changed since they were read, so the
  // next read replaces what is on the form; any other read leaves it alone.
  const [readQuestions, setReadQuestions] = useState(storedQuestions);
  // Whether any read has filled the form, so one that fails and recovers keeps the edits.
  const [seeded, setSeeded] = useState(!!storedQuestions);
  const [refused, setRefused] = useState(false);
  if (storedQuestions !== readQuestions) {
    setReadQuestions(storedQuestions);
    if (storedQuestions && (refused || !seeded)) {
      setSeeded(true);
      setQuestions(storedQuestions.asked);
      setStartedFrom(storedQuestions.asked);
      setRefused(false);
      setUnsure(false);
    }
  }
  const [loading, setLoading] = useState(false);
  /** The save the host is asked about; it stays while the question closes. */
  const [asking, setAsking] = useState<{ save: Save; requestId: string } | null>(null);
  const [editScope, setEditScope] = useState<EditScope>("all");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const clearError = (key: keyof FieldErrors) =>
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));

  const calendarHref = groupPath(groupId, "/calendar");
  const detailHref = groupPath(
    groupId,
    `/calendar/${eventId}${occurrenceISO ? `?occurrence=${encodeURIComponent(occurrenceISO)}` : ""}`
  );

  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  /** Says why a save failed. One that found the event cancelled re-reads the page, which then opens the event's own. */
  const sayFailed = (code: string | undefined, fallback: string) => {
    const refusal = cancelRefusal(code);
    toast.error(refusal ?? fallback);
    if (refusal) router.refresh();
  };

  // A co-host can't write a cancelled date, so their save lands on no row and says nothing of why.
  const cancelledSince = async (): Promise<string | null> => {
    const { data } = await supabase.from("events").select("*").eq("id", eventId).eq("group_id", groupId).maybeSingle();
    if (!data || !isCancelledDate(dateState(data as Event, data.start_time))) return null;
    return isFuture(data.start_time) ? CANCELLED_EDIT : STARTED_EDIT;
  };

  /** Stores the questions when they changed; the failed save's code when it didn't, and then nothing else saves. */
  const saveQuestions = async (): Promise<{ code?: string } | null> => {
    if (!isRsvpEnabled || !(unsure || questionsChanged(questions, startedFrom))) return null;
    const { error } = await supabase.rpc("event_questions_save", {
      _event_id: eventId,
      ...questionArgs(questions, startedFrom),
    });
    setUnsure(!!error);
    if (!error) {
      setStartedFrom(questions);
      return null;
    }
    logError("Failed to save the event's questions", error, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
    if (questionsStale(error.code)) {
      setRefused(true);
      router.refresh();
    }
    return { code: error.code };
  };

  /**
   * Stores the four "Getting there" fields that changed, on the whole event whichever date the form is for.
   * Apart from the event's own save, so it never asks whether to tell people. The failed save's code when it didn't.
   */
  const saveGettingThere = async (): Promise<{ code?: string } | null> => {
    if (!loadedGettingThere) return null;
    const change = gettingThereChange(
      valuesOf(gettingThere, contactChoices, loadedGettingThere.contact_profile_id),
      loadedGettingThere,
      unsureThere,
    );
    if (Object.keys(change).length === 0) return null;
    const { data, error } = await supabase
      .from("events")
      .update(change)
      .eq("id", eventRootId(event))
      .eq("group_id", groupId)
      .select("id");
    if (!error && data.length > 0) {
      // A read may have arrived while this was saving.
      setLoadedGettingThere((current) => (current ? { ...current, ...change } : current));
      setUnsureThere([]);
      setContactChosen(false);
      return null;
    }
    logError("Failed to save how to get to the event", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
    setUnsureThere(Object.keys(change) as (keyof GettingThereValues)[]);
    // The contact stopped being a host since the form was read; a new read drops them from the choices.
    if (error?.code === CHECK_VIOLATION) router.refresh();
    return { code: error?.code };
  };

  /** Saves the photo's words when they are all that changed. The failed save's code when it didn't. */
  const saveDescription = async (change: CoverChange<File>): Promise<{ code?: string } | null> => {
    if (!loadedCover || !(change.kind === "description" || (change.kind === "none" && unsureCover))) return null;
    const description = cover.description.trim() || null;
    const saved = await saveCoverDescription(supabase, { id: eventId, groupId }, loadedCover.url, description);
    setUnsureCover(!saved.ok);
    if (saved.ok) {
      // A read may have brought another photo while this was saving.
      setLoadedCover((current) => (current?.url === loadedCover.url ? { ...current, description } : current));
      return null;
    }
    // Another host may have changed the photo; a new read brings theirs.
    if (!cancelRefusal(saved.code)) router.refresh();
    return { code: saved.code };
  };

  /** Stores or removes the photo once the event is saved. What to tell the host when it didn't work; the event then has the photo it had. */
  const saveCover = async (change: CoverChange<File>): Promise<string | null> => {
    if (change.kind !== "photo" && change.kind !== "remove") return null;
    const target = { id: eventId, groupId };
    const saved =
      change.kind === "photo" ? await saveCoverPhoto(supabase, target, change) : await removeCoverPhoto(supabase, target);
    if (saved.ok) return null;
    return cancelRefusal(saved.code) ?? (change.kind === "photo" ? COVER_UPLOAD_FAILED : COVER_REMOVE_FAILED);
  };

  const deleteAnswered = async (id: string): Promise<boolean> => {
    const { data, error } = await supabase
      .from("event_questions")
      .delete()
      .eq("id", id)
      .eq("event_id", eventId)
      .select("id");
    if (error || !data.length) {
      logError("Failed to delete a question", error ?? { code: "no_rows" }, { route: "/g/[groupId]/calendar/[id]/edit", ids: { event: eventId } });
      toast.error(DELETE_QUESTION_FAILED);
      // No row and no error: another host deleted it already.
      if (!error) setRefused(true);
      router.refresh();
      return false;
    }
    setStartedFrom((held) => held.filter((q) => q.id !== id));
    router.refresh();
    return true;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const isRecurringSeries = !!event.recurrence_frequency && !event.series_id;
    const isSingleOccurrenceEdit = isRecurringSeries && !!occurrenceISO && editScope === "this";

    const found: FieldErrors = {};
    if (!isValidEndTime(startTime, endTime)) {
      found.end_time = "Enter an end time after the start time.";
    }
    const trimmedMeetingUrl = meetingUrl.trim();
    // A moved date takes its meeting from its series, so it has none of its own to check.
    if (!isSingleOccurrenceEdit && !event.series_id) {
      Object.assign(found, meetingFieldErrors(trimmedMeetingUrl, meetingId, meetingPasscode));
    }
    // An event with no end shows a suggested one, which counts once the start or the end is changed.
    const isEndSuggested = startTime === loaded.start && endTime === shownEnd;
    const timeChanges = everyDateTimeChanges(
      { start: startTime, end: isEndSuggested ? loaded.end : endTime },
      loaded,
      timeZone,
      isRecurringSeries && occurrenceISO ? event.start_time : null
    );
    const spotForm = {
      startAt: timeChanges.start_time ?? event.start_time,
      repeats: isRecurringSeries,
      asks: isRsvpEnabled,
      timeZone,
      stored: event,
    };
    if (!isSingleOccurrenceEdit && !event.series_id) Object.assign(found, spotErrors(spots, spotForm));
    const asksQuestions = isRsvpEnabled && !isSingleOccurrenceEdit && !event.series_id;
    const foundInQuestions = asksQuestions ? questionErrors(questions) : {};
    setErrors(found);
    setEmptyQuestions(foundInQuestions);
    const firstInvalid = Object.keys(found)[0] ?? Object.keys(foundInQuestions)[0];
    if (firstInvalid) {
      setFocusTarget({ id: firstInvalid });
      return;
    }

    setLoading(true);

    const formData = new FormData(e.currentTarget);
    const nextLocation = (formData.get("location") as string)?.trim() ?? "";
    const title = formData.get("title") as string;
    const description = (formData.get("description") as string) || null;

    const place = nextLocation || null;
    const both = {
      title,
      description,
      // Left out when it wasn't changed, as the times are: another host may have changed it since.
      ...(nextLocation !== loadedLocation.trim() ? { location: place } : {}),
      is_rsvp_enabled: isRsvpEnabled,
    };
    let save: Save;
    let before = { start_time: event.start_time, end_time: event.end_time, location: event.location };
    if (isSingleOccurrenceEdit && occurrenceISO) {
      save = {
        date: dayKey(occurrenceISO, timeZone),
        change: { ...both, ...oneDateTimes({ start: startTime, end: endTime }, loaded, shownEnd, timeZone, event, occurrenceISO) },
        asksQuestions: false,
        cover: { kind: "none" },
        next: calendarHref,
      };
      before = { ...before, start_time: occurrenceISO, end_time: occurrenceEndTime(event, occurrenceISO) };
    } else {
      let next = detailHref;
      if (isRecurringSeries && occurrenceISO && timeChanges.start_time) {
        // The date the form was opened for moves with the series, and its old day may no longer be one of the dates.
        const movedTo = localToUTCISO(startTime, timeZone);
        const isHeld = seriesHeldOn({ ...event, start_time: timeChanges.start_time }, movedTo, timeZone);
        next = groupPath(groupId, `/calendar/${eventId}${isHeld ? `?occurrence=${encodeURIComponent(movedTo)}` : ""}`);
      }
      save = {
        date: null,
        change: {
          ...both,
          ...timeChanges,
          // A moved date follows its series, so it never carries a choice of its own.
          ...(event.series_id
            ? {}
            : {
                show_attendee_list: showAttendees,
                ...chatColumn(chatOn, chatForm),
                meeting_url: trimmedMeetingUrl || null,
                meeting_id: meetingId.trim() || null,
                meeting_passcode: meetingPasscode.trim() || null,
                meeting_show_on_dashboard: meetingShowOnDashboard,
                meeting_lead_minutes: Number(meetingLeadMinutes),
                ...(sharingTouched ? sharingColumns(ownSharing) : {}),
                reminder_days_before: reminderDays,
                ...headCounts,
                ...spotColumns(spots, spotForm),
                ask_food_needs: asksFoodNeeds,
                // Sent only by the person it is about, and only when they changed it.
                ...(loadedShowAsHost !== null && (hostSent || showAsHost !== loadedShowAsHost)
                  ? { show_maker_as_host: showAsHost }
                  : {}),
              }),
        },
        asksQuestions,
        cover: event.series_id ? { kind: "none" } : coverChange(cover, loadedCover),
        next,
      };
    }

    save.change = { ...resentFacts({ ...before, location: place }, sent), ...save.change };
    const question = { action: "change" as const, eventId, date: save.date, change: save.change };
    if ((sent.length > 0 || needsQuestion(before, save.change)) && (await checkTell(supabase, question)) === "ask") {
      setLoading(false);
      setAsking({ save, requestId: crypto.randomUUID() });
      setIsAsking(true);
      return;
    }
    await write(save, null);
    setLoading(false);
  };

  /** Saves a checked form, and with `tell` tells people too. */
  const write = async (save: Save, tell: Tell | null) => {
    const failed = (code: string | undefined) => {
      // The question can be answered again after any failure but one that means the event changed since.
      if (cancelRefusal(code) || questionsStale(code)) setIsAsking(false);
      sayFailed(code, failureMessage(save.date ? "save this date" : "save the event"));
    };
    const failedQuestions = save.asksQuestions ? await saveQuestions() : null;
    if (failedQuestions) return failed(failedQuestions.code);
    const failedGettingThere = await saveGettingThere();
    if (failedGettingThere) return failed(failedGettingThere.code);
    const failedDescription = save.date || event.series_id ? null : await saveDescription(save.cover);
    if (failedDescription) return failed(failedDescription.code);

    let missed = false;
    setSent((held) => sentFacts(held, save.change));
    if ("show_maker_as_host" in save.change) setHostSent(true);
    if (tell) {
      const done = await actAndTell({ action: "change", eventId, date: save.date, change: save.change }, tell);
      if (!done.ok) return failed(done.code);
      missed = done.missed;
    } else if (save.date) {
      const done = await saveDateOnly(supabase, eventId, save.date, save.change);
      if (!done.ok) return failed(done.code);
    } else {
      // Edit all events in the series (or a one-off / exception event). A
      // zero-row match is a stale or cross-group id, not a success.
      const { data: updated, error } = await supabase
        .from("events")
        .update(save.change)
        .eq("id", eventId)
        .eq("group_id", groupId)
        .select("id");
      if (error) return failed(error.code);
      if (!updated?.length) {
        const cancelled = await cancelledSince();
        toast.error(cancelled ?? failureMessage("save the event"));
        if (cancelled) {
          setIsAsking(false);
          router.refresh();
        }
        return;
      }
    }

    const coverFailed = await saveCover(save.cover);
    setSent([]);
    setIsAsking(false);
    if (missed) toast.warning(SAVED_NOT_ALL_TOLD);
    else toast.success(save.date ? "Date saved." : "Event saved.");
    if (coverFailed) toast.error(coverFailed);
    if (save.date) {
      router.push(save.next);
      return;
    }
    router.replace(save.next);
    router.refresh();
  };

  const handleStartTimeChange = (nextStartTime: string) => {
    const previousSuggestedEndTime = addHour(startTime);
    setStartTime(nextStartTime);

    if (!endTime || endTime === previousSuggestedEndTime || !isValidEndTime(nextStartTime, endTime)) {
      setEndTime(addHour(nextStartTime));
    }
  };

  const isRecurringSeries = !!event.recurrence_frequency && !event.series_id;
  const showScopeChoice = isRecurringSeries && !!occurrenceISO;
  // The form is for one date: "This date only" is picked, or the date was moved on its own.
  const editsOneDate = (showScopeChoice && editScope === "this") || !!event.series_id;

  const chatForm = {
    messagesOn,
    asks: isRsvpEnabled,
    repeats: isRecurringSeries,
    oneDate: !!event.series_id,
    showsNames: showAttendees,
  };

  const occurrenceLabel = occurrenceISO ? formatEventDate(occurrenceISO, timeZone) : null;

  return (
    <PageContainer size="reading">
      <GoogleMapsScript />
      <PageHeader
        title="Edit event"
        subtitle={event.title}
        backHref={detailHref}
        backLabel={`Back to ${event.title}`}
      />
      <Card>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <RequiredLegend />

            {showScopeChoice && (
              <div className="space-y-3 rounded-2xl border border-brand-accent/50 bg-brand-bg-light/40 p-4">
                <div>
                  <h2 className="font-sans text-lg font-semibold text-foreground">Repeating event</h2>
                  <p className="text-base text-muted-foreground">
                    You&apos;re editing the date <span className="font-medium text-foreground">{occurrenceLabel}</span>.
                    Save your changes for this date only, or for every date.
                  </p>
                </div>
                <Label htmlFor="edit_scope" className="sr-only">Save changes for</Label>
                <Select
                  items={SCOPE_ITEMS}
                  value={editScope}
                  onValueChange={(v) => setEditScope((v ?? "all") as EditScope)}
                >
                  <SelectTrigger id="edit_scope" className="w-full bg-card text-base">
                    <SelectValue>
                      {editScope === "this" ? "This date only" : "Every date"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {SCOPE_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="title" className="text-lg" required>Title</Label>
              <Input id="title" name="title" required defaultValue={event.title} className="text-lg" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description" className="text-lg">Description</Label>
              <Textarea id="description" name="description" rows={4} defaultValue={event.description || ""} className="text-lg" />
            </div>

            {!editsOneDate && (
              <CoverPhotoField
                value={cover}
                onChange={setCover}
                stored={loadedCover && { src: coverSrc, shape: loadedCover.shape }}
              />
            )}

            <div className="space-y-2">
              <Label htmlFor="location" className="text-lg">Location</Label>
              <LocationInput
                id="location"
                name="location"
                value={location}
                onChange={setLocation}
              />
            </div>

            {loadedGettingThere ? (
              <GettingThereFields
                value={gettingThere}
                onChange={(next) => {
                  if (next.contactId !== gettingThere.contactId) {
                    setContactChosen(next.contactId !== loadedGettingThere?.contact_profile_id);
                  }
                  setGettingThere(next);
                }}
                choices={contactChoices}
                repeats={isRecurringSeries || !!event.series_id}
              />
            ) : (
              <ErrorState thing={GETTING_THERE.toLowerCase()} />
            )}

            <EventTimeFields
              startTime={startTime}
              endTime={endTime}
              onStartTimeChange={handleStartTimeChange}
              onEndTimeChange={(value) => {
                setEndTime(value);
                clearError("end_time");
              }}
              timeZone={timeZone}
              endError={errors.end_time}
            />

            <div className="flex items-center gap-3">
              <Switch
                id="is_rsvp_enabled"
                checked={isRsvpEnabled}
                onCheckedChange={setIsRsvpEnabled}
              />
              <Label htmlFor="is_rsvp_enabled" className="text-lg">Ask for RSVPs</Label>
            </div>

            {/* These live on the series: not shown when saving one date of it,
                or on a moved date, which follow the series. */}
            {editsOneDate ? (
              <p className="text-base text-muted-foreground">{WHOLE_EVENT_LINE}</p>
            ) : (
              <>
                {isRsvpEnabled && <ShowAttendeesField checked={showAttendees} onChange={setShowAttendees} />}
                {chatShown(chatForm) && (
                  <EventChatField checked={chatOn} onChange={setChatOn} showsNames={showAttendees} />
                )}
                {isRsvpEnabled && <HeadCountFields value={headCounts} onChange={setHeadCounts} />}
                {isRsvpEnabled && (
                  <SpotFields
                    value={spots}
                    onChange={(next) => {
                      setSpots(next);
                      if (next.limit !== spots.limit) clearError("spot_limit");
                      if (next.replyBy !== spots.replyBy) clearError("reply_by");
                    }}
                    repeats={isRecurringSeries}
                    errors={errors}
                  />
                )}
                {isRsvpEnabled &&
                  (storedQuestions ? (
                    <QuestionsSection
                      questions={questions}
                      onChange={(next) => {
                        setQuestions(next);
                        setEmptyQuestions((held) => stillEmpty(held, next));
                      }}
                      foodNeeds={asksFoodNeeds}
                      onFoodNeedsChange={setAsksFoodNeeds}
                      errors={emptyQuestions}
                      stored={storedQuestions.asked}
                      answeredIds={storedQuestions.answeredIds}
                      onDeleteAnswered={deleteAnswered}
                    />
                  ) : (
                    <ErrorState thing={QUESTIONS_TITLE.toLowerCase()} />
                  ))}
                {loadedShowAsHost !== null && <ShowAsHostField checked={showAsHost} onChange={setShowAsHost} />}
                <CoHostsSection
                  groupId={groupId}
                  eventId={eventId}
                  makerId={event.created_by}
                  coHosts={changedCoHosts ?? coHosts}
                  onChange={(change) => setChangedCoHosts((held) => change(held ?? coHosts ?? []))}
                  canChange={canDelete}
                />
                <MeetingFieldsSection
                  meetingUrl={meetingUrl}
                  onMeetingUrlChange={(value) => {
                    setMeetingUrl(value);
                    clearError("meeting_url");
                  }}
                  meetingId={meetingId}
                  onMeetingIdChange={setMeetingId}
                  passcode={meetingPasscode}
                  onPasscodeChange={setMeetingPasscode}
                  showOnDashboard={meetingShowOnDashboard}
                  onShowOnDashboardChange={setMeetingShowOnDashboard}
                  leadMinutes={meetingLeadMinutes}
                  onLeadMinutesChange={setMeetingLeadMinutes}
                  isRecurring={isRecurringSeries}
                  errors={errors}
                />
                <ReminderField
                  value={reminderDays}
                  onChange={setReminderDays}
                  groupOff={groupRemindersOff}
                  hasReplyBy={isRsvpEnabled && !isRecurringSeries && spots.replyBy !== ""}
                />
                <CalendarSharingFields
                  groupSharing={groupSharing}
                  own={ownSharing}
                  onChange={(next) => {
                    setOwnSharing(next);
                    setSharingTouched(true);
                  }}
                  isRecurring={isRecurringSeries}
                />
              </>
            )}

            <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row">
              <Button type="submit" size="lg" disabled={loading}>
                {loading ? "Saving…" : "Save changes"}
              </Button>
              <Button size="lg" variant="outline" nativeButton={false} render={<Link href={detailHref} />}>
                Cancel
              </Button>
            </div>
            {(canDelete || cancelChoices.targets.length > 0) && (
              <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:flex-wrap">
                <CancelEventActions choices={cancelChoices} onDone={() => router.push(detailHref)} />
                {canDelete && (
                  <DeleteEventAction
                    groupId={groupId}
                    event={event}
                    occurrenceISO={occurrenceISO}
                    timeZone={timeZone}
                    size="lg"
                    className="sm:ml-auto"
                  />
                )}
              </div>
            )}
          </form>
          {asking && (
            <TellChangeDialog
              key={asking.requestId}
              open={isAsking}
              requestId={asking.requestId}
              onClose={() => setIsAsking(false)}
              onSave={(tell) => write(asking.save, tell)}
            />
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
