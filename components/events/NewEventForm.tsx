"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label, RequiredLegend } from "@/components/ui/label";
import { FieldError, invalidFieldProps } from "@/components/ui/field-error";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { GoogleMapsScript } from "@/components/GoogleMapsScript";
import { CopyTimeFields, EventTimeFields } from "@/components/events/EventTimeFields";
import { CoHostsField } from "@/components/events/CoHostsField";
import { CopiedItems } from "@/components/events/CopiedItems";
import { LocationInput } from "@/components/events/LocationInput";
import { MeetingFieldsSection, meetingFieldErrors, type MeetingFieldErrors } from "@/components/events/MeetingFieldsSection";
import { CoverPhotoField } from "@/components/events/CoverPhotoField";
import { CalendarSharingFields } from "@/components/events/CalendarSharingFields";
import { HeadCountFields } from "@/components/events/HeadCountFields";
import { QuestionsSection } from "@/components/events/QuestionsSection";
import { ReminderField } from "@/components/events/ReminderField";
import { NO_HEAD_COUNT_SETTINGS, type HeadCountSettings } from "@/lib/events/headCounts";
import { questionArgs, questionErrors, stillEmpty, type EventQuestion } from "@/lib/events/questions";
import { SpotFields } from "@/components/events/SpotFields";
import {
  CHOOSE_DATE,
  copyContactChoices,
  copyEndIsPartial,
  copyEndValue,
  copyStartValue,
  copyTimes,
  itemsToAdd,
  NOT_ALL_COPIED,
} from "@/lib/events/copyEvent";
import { saveCopiedParts } from "@/lib/events/copySave";
import type { EventCopySource } from "@/lib/events/copySource";
import { NO_SPOT_DRAFT, spotColumns, spotErrors } from "@/lib/events/spots";
import { COVER_UPLOAD_FAILED, coverChange, coverDraftOf, type CoverDraft } from "@/lib/events/coverPhoto";
import { saveCoverPhoto } from "@/lib/events/coverPhotoActions";
import { EventChatField } from "@/components/events/EventChatField";
import { chatColumn, chatShown } from "@/lib/events/chat";
import { EVERY_ERROR, EVERY_LABEL, EVERY_START, everyNumber, repeatsLine } from "@/lib/events/repeatEvery";
import { ShowAttendeesField } from "@/components/events/ShowAttendeesField";
import { TellGroupField } from "@/components/events/TellGroupField";
import { tellGroupHelp, tellGroupShown, tellGroupStartsOn } from "@/lib/events/tellGroup";
import { ShowAsHostField } from "@/components/events/ShowAsHostField";
import { GettingThereFields } from "@/components/events/GettingThereFields";
import { draftOf, NO_GETTING_THERE_DRAFT, valuesOf } from "@/components/events/gettingThereDraft";
import { chosenContact, type ContactPerson } from "@/lib/events/gettingThere";
import type { GroupReminders } from "@/lib/events/reminders";
import { eventSharing, hasOwnSharing, SHARE_ALL, sharingColumns, type CalendarSharing } from "@/lib/calendar/sharing";
import { nextWholeHour } from "@/components/events/eventTimes";
import { ensureGroupCalendar } from "@/lib/groups/calendar";
import { groupPath } from "@/lib/groups/active";
import { addHour, isValidEndTime } from "@/lib/time/datetimeLocal";
import { failureMessage } from "@/lib/errorCopy";
import { localToUTCISO } from "@/lib/time/zone";
import { logError } from "@/lib/log";
import type { Event } from "@/lib/types";

type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";
type RecurrenceEndMode = "never" | "count" | "until";

const RECURRENCE_LABELS: Record<RecurrenceFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

const END_MODE_LABELS: Record<RecurrenceEndMode, string> = {
  never: "Never",
  count: "After a number of times",
  until: "On a date",
};

const RECURRENCE_ITEMS = (Object.keys(RECURRENCE_LABELS) as RecurrenceFrequency[]).map(
  (value) => ({ value, label: RECURRENCE_LABELS[value] })
);
const END_MODE_ITEMS = (Object.keys(END_MODE_LABELS) as RecurrenceEndMode[]).map(
  (value) => ({ value, label: END_MODE_LABELS[value] })
);

interface NewEventFormProps {
  groupId: string;
  groupName: string;
  /** The caller's own org, resolved server-side; stamps the calendar insert when one is needed. */
  orgId: string;
  /** The group's calendar, or null when the group has none yet. */
  calendarId: string | null;
  /** The org's zone, resolved by the server; the form's times are its wall clock. */
  timeZone: string;
  /** What the group's calendar subscriptions share; null when it couldn't be loaded. */
  groupSharing: CalendarSharing | null;
  /** The group's default for a new event's reminder, and whether its reminders are on. */
  groupReminders: GroupReminders;
  /** Whether the church has Messages on; without it an event has no chat. */
  messagesOn: boolean;
  /** Who can be the contact on the day; null when they couldn't be read. */
  contactChoices: ContactPerson[] | null;
  /** The event this one starts from, with its cover photo's file; left out on an ordinary Add event. */
  copy?: EventCopySource & { photo: File | null };
}

type FieldErrors = MeetingFieldErrors & {
  start_time?: string;
  end_time?: string;
  spot_limit?: string;
  reply_by?: string;
  recurrence_interval?: string;
  recurrence_count?: string;
  recurrence_until?: string;
};

const isStillToStart = (startISO: string) => new Date(startISO).getTime() > Date.now();

/** Stands in for a start still to choose, so the other fields are checked all the same. */
const ANY_LATER_START = "9999-12-31T00:00:00.000Z";

/** A start the field can't give yet, such as one cleared to type another, has not passed. */
function startHasPassed(start: string, timeZone: string, now: number): boolean {
  try {
    return !(new Date(localToUTCISO(start, timeZone)).getTime() > now);
  } catch {
    return false;
  }
}

type SavedSchedule = Pick<
  Event,
  "start_time" | "end_time" | "recurrence_frequency" | "recurrence_interval" | "recurrence_end_mode" | "recurrence_count" | "recurrence_until"
>;

const headCountSettings = ({ ask_head_counts, allow_others, others_limit, ask_childcare }: HeadCountSettings): HeadCountSettings => ({
  ask_head_counts,
  allow_others,
  others_limit,
  ask_childcare,
});

/** A copied photo is held as one just picked, so saving stores it as the new event's own file. */
function startingCover(copy: NewEventFormProps["copy"]): CoverDraft<File> {
  if (!copy?.cover || !copy.photo) return coverDraftOf<File>(null);
  return { photo: { picked: copy.photo, shape: copy.cover.shape }, description: copy.cover.description ?? "" };
}

/** A new id for each copied question and choice, by the one it has on the first event. */
const newIdsFor = (questions: EventQuestion[]) =>
  new Map(questions.flatMap((q) => [q, ...q.choices]).map(({ id }) => [id, crypto.randomUUID() as string]));

const withNewIds = (questions: EventQuestion[], ids: Map<string, string>): EventQuestion[] => {
  const renew = <T extends { id: string }>(row: T): T => ({ ...row, id: ids.get(row.id) ?? row.id });
  return questions.map((q) => ({ ...renew(q), choices: q.choices.map(renew) }));
};

/** The four columns of a new event. The contact is left out when the choices couldn't be read. */
function newEventGettingThere(draft: typeof NO_GETTING_THERE_DRAFT, choices: ContactPerson[] | null) {
  const { contact_profile_id, ...texts } = valuesOf(draft, choices, null);
  return choices ? { ...texts, contact_profile_id } : texts;
}

export function NewEventForm({
  groupId,
  groupName,
  orgId,
  calendarId,
  timeZone,
  groupSharing,
  groupReminders,
  messagesOn,
  contactChoices: groupHosts,
  copy,
}: NewEventFormProps) {
  const from = copy?.event;
  // Made here, so adding again after a dropped connection doesn't add a second event.
  const [eventId] = useState(() => crypto.randomUUID());
  const [loading, setLoading] = useState(false);
  const [isRsvpEnabled, setIsRsvpEnabled] = useState(from?.is_rsvp_enabled ?? true);
  const [showAttendees, setShowAttendees] = useState(from?.show_attendee_list ?? true);
  const [showAsHost, setShowAsHost] = useState(copy?.showAsHost ?? true);
  const [chatOn, setChatOn] = useState(!!from?.chat_enabled && messagesOn);
  const [headCounts, setHeadCounts] = useState(() => (from ? headCountSettings(from) : NO_HEAD_COUNT_SETTINGS));
  const [spots, setSpots] = useState(() => ({ ...NO_SPOT_DRAFT, limit: String(from?.spot_limit ?? "") }));
  const [questions, setQuestions] = useState<EventQuestion[]>(copy?.questions ?? []);
  // The save refuses an id another event holds. Made for each form, since the browser's Back opens a new form on
  // the same page data, and left out of what is drawn, since the server draws the form too.
  const [copiedIds] = useState(() => newIdsFor(copy?.questions ?? []));
  const [asksFoodNeeds, setAsksFoodNeeds] = useState(from?.ask_food_needs ?? false);
  const [emptyQuestions, setEmptyQuestions] = useState<Record<string, string>>({});
  const [isRecurring, setIsRecurring] = useState(!!from?.recurrence_frequency);
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<RecurrenceFrequency>(from?.recurrence_frequency ?? "weekly");
  const [recurrenceEvery, setRecurrenceEvery] = useState(() => (from ? String(from.recurrence_interval) : EVERY_START));
  const [recurrenceEndMode, setRecurrenceEndMode] = useState<RecurrenceEndMode>(from?.recurrence_end_mode ?? "never");
  const [recurrenceCount, setRecurrenceCount] = useState(() => String(from?.recurrence_count ?? 4));
  const [recurrenceUntil, setRecurrenceUntil] = useState("");
  const [cover, setCover] = useState(() => startingCover(copy));
  const [location, setLocation] = useState(from?.location ?? "");
  const [gettingThere, setGettingThere] = useState(() =>
    copy
      ? { ...draftOf(copy.event), contactId: chosenContact(copy.event.contact_profile_id, copyContactChoices(groupHosts ?? [], copy.coHosts)) }
      : NO_GETTING_THERE_DRAFT
  );
  const [meetingUrl, setMeetingUrl] = useState(from?.meeting_url ?? "");
  const [meetingId, setMeetingId] = useState(from?.meeting_id ?? "");
  const [meetingPasscode, setMeetingPasscode] = useState(from?.meeting_passcode ?? "");
  const [meetingShowOnDashboard, setMeetingShowOnDashboard] = useState(from?.meeting_show_on_dashboard ?? true);
  const [meetingLeadMinutes, setMeetingLeadMinutes] = useState(() => String(from?.meeting_lead_minutes ?? 15));
  const [ownSharing, setOwnSharing] = useState<CalendarSharing | null>(
    from && hasOwnSharing(from) ? eventSharing(groupSharing ?? SHARE_ALL, from) : null
  );
  const [reminderDays, setReminderDays] = useState(from?.reminder_days_before ?? groupReminders.defaultDays);
  // Null until the person touches the switch; until then it follows Repeats and How often.
  const [tellGroupChoice, setTellGroupChoice] = useState<boolean | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const chatForm = { messagesOn, asks: isRsvpEnabled, repeats: isRecurring, oneDate: false, showsNames: showAttendees };
  const [errors, setErrors] = useState<FieldErrors>({});
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const clearError = (key: keyof FieldErrors) =>
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  const everyTyped = everyNumber(recurrenceEvery);
  const repeatsWords = everyTyped === null ? null : repeatsLine(recurrenceFrequency, everyTyped);
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();
  const calendarHref = groupPath(groupId, "/calendar");

  const rawDate = searchParams.get("date");
  const prefillDate = rawDate ? rawDate.split("T")[0] : null;
  const [typedStart, setTypedStart] = useState(() =>
    prefillDate ? `${prefillDate}T09:00` : nextWholeHour(timeZone)
  );
  const [typedEnd, setTypedEnd] = useState(() => addHour(typedStart));
  const [copiedTimes, setCopiedTimes] = useState(() => (from ? copyTimes(from, timeZone) : null));
  const startTime = copiedTimes ? copyStartValue(copiedTimes) : typedStart;
  const endTime = copiedTimes ? copyEndValue(copiedTimes) : typedEnd;
  const [coHosts, setCoHosts] = useState(copy?.coHosts ?? []);
  const contactChoices = groupHosts && copyContactChoices(groupHosts, coHosts);

  useEffect(() => {
    if (focusTarget) document.getElementById(focusTarget.id)?.focus();
  }, [focusTarget]);

  // The start can pass while the form is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const tellGroup = tellGroupShown({
    choice: tellGroupChoice,
    startsOn: tellGroupStartsOn({ repeats: isRecurring, frequency: recurrenceFrequency, interval: everyNumber(recurrenceEvery) }),
    startPassed: startHasPassed(startTime, timeZone, now),
  });

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const found: FieldErrors = {};
    if (!startTime) found.start_time = CHOOSE_DATE;
    if (!isValidEndTime(startTime, endTime) || (copiedTimes && copyEndIsPartial(copiedTimes))) {
      found.end_time = "Enter an end time after the start time.";
    }
    const spotForm = {
      startAt: startTime ? localToUTCISO(startTime, timeZone) : ANY_LATER_START,
      repeats: isRecurring,
      asks: isRsvpEnabled,
      timeZone,
      stored: { spot_limit: null, reply_by: null },
    };
    Object.assign(found, spotErrors(spots, spotForm));

    const every = everyNumber(recurrenceEvery);
    if (isRecurring && every === null) found.recurrence_interval = EVERY_ERROR;

    const parsedRecurrenceCount = Number(recurrenceCount);
    if (
      isRecurring &&
      recurrenceEndMode === "count" &&
      (!Number.isInteger(parsedRecurrenceCount) || parsedRecurrenceCount < 2 || parsedRecurrenceCount > 999)
    ) {
      found.recurrence_count = "Enter a number from 2 to 999.";
    }

    if (isRecurring && recurrenceEndMode === "until") {
      const untilDate = new Date(recurrenceUntil);
      const firstStartDate = new Date(startTime);
      // Both are datetime-local strings (same timezone offset implicit), so
      // comparing them as browser-local Dates is valid for ordering checks.
      if (!recurrenceUntil) {
        found.recurrence_until = "Enter the date the event stops repeating.";
      } else if (Number.isNaN(untilDate.getTime()) || untilDate.getTime() < firstStartDate.getTime()) {
        found.recurrence_until = "Enter a date on or after the first event.";
      }
    }

    const trimmedMeetingUrl = meetingUrl.trim();
    Object.assign(found, meetingFieldErrors(trimmedMeetingUrl, meetingId, meetingPasscode));

    const foundInQuestions = isRsvpEnabled ? questionErrors(questions) : {};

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
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const title = formData.get("title") as string;
    const description = (formData.get("description") as string) || null;

    const resolvedCalendarId =
      calendarId ?? (await ensureGroupCalendar(supabase, orgId, groupId, groupName));
    if (!resolvedCalendarId) {
      setLoading(false);
      toast.error(failureMessage("add the event"));
      return;
    }

    const event = {
      id: eventId,
      title,
      description,
      location: nextLocation || null,
      // Sent blank too, so adding again after a lost reply stores what the form holds now.
      ...newEventGettingThere(gettingThere, groupHosts),
      start_time: localToUTCISO(startTime, timeZone),
      end_time: endTime ? localToUTCISO(endTime, timeZone) : null,
      group_id: groupId,
      calendar_id: resolvedCalendarId,
      is_rsvp_enabled: isRsvpEnabled,
      show_attendee_list: showAttendees,
      ...chatColumn(chatOn, chatForm),
      ...headCounts,
      ...spotColumns(spots, spotForm),
      ask_food_needs: asksFoodNeeds,
      created_by: user?.id,
      // Sent on or off, so adding again after a lost reply stores the latest choice.
      ...(user?.id ? { show_maker_as_host: showAsHost } : {}),
      recurrence_frequency: isRecurring ? recurrenceFrequency : null,
      recurrence_interval: isRecurring ? (every ?? 1) : 1,
      recurrence_end_mode: isRecurring ? recurrenceEndMode : null,
      recurrence_count: isRecurring && recurrenceEndMode === "count" ? parsedRecurrenceCount : null,
      recurrence_until:
        isRecurring && recurrenceEndMode === "until"
          ? localToUTCISO(recurrenceUntil, timeZone)
          : null,
      meeting_url: trimmedMeetingUrl || null,
      meeting_id: meetingId.trim() || null,
      meeting_passcode: meetingPasscode.trim() || null,
      meeting_show_on_dashboard: meetingShowOnDashboard,
      meeting_lead_minutes: Number(meetingLeadMinutes),
      reminder_days_before: reminderDays,
      ...sharingColumns(ownSharing),
    };
    const { _questions } = questionArgs(isRsvpEnabled ? withNewIds(questions, copiedIds) : [], []);
    // The start can have passed since the form last drew; the server refuses it as well.
    const startsLater = isStillToStart(event.start_time);
    const { error } = await supabase.rpc("event_add_and_tell", {
      _event: event,
      _questions,
      _tell_group: startsLater && tellGroup.on,
    });

    if (error) {
      setLoading(false);
      logError("Failed to add an event", error, { ids: { group: groupId } });
      toast.error(failureMessage("add the event"));
      return;
    }

    const copied = !copy || (await saveParts(event));
    // Who may store the photo is read from the event, so the event comes first.
    const photo = coverChange(cover, null);
    const saved = photo.kind === "photo" ? await saveCoverPhoto(supabase, { id: eventId, groupId }, photo) : { ok: true };
    // Save stays held while the page changes: a second one would add the copied items again.
    if (copied) toast.success("Event added.");
    else toast.warning(NOT_ALL_COPIED);
    if (!saved.ok) toast.error(COVER_UPLOAD_FAILED);
    router.push(groupPath(groupId, `/calendar/${eventId}`));
  };

  /** Stores what a copy holds beside the event itself; false when any of it wasn't stored. */
  const saveParts = (event: SavedSchedule) => {
    const contactId = chosenContact(gettingThere.contactId, contactChoices ?? []);
    return saveCopiedParts(
      supabase,
      { id: eventId, groupId },
      {
        coHostIds: coHosts.map((host) => host.id),
        // The database takes a co-host as the contact only once they are a co-host.
        contactId: contactId && !chosenContact(contactId, groupHosts ?? []) ? contactId : null,
        membersAddItems: !!copy?.membersAddItems,
        items: itemsToAdd({ ...copy!.event, ...event }, copy?.items ?? [], timeZone, new Date()),
        itemsLater: (rest) => itemsToAdd({ ...copy!.event, ...event }, rest, timeZone, new Date()),
      },
    );
  };

  const removeCoHost = async (id: string) => {
    const left = coHosts.filter((host) => host.id !== id);
    setCoHosts(left);
    const choices = copyContactChoices(groupHosts ?? [], left);
    setGettingThere((held) => ({ ...held, contactId: chosenContact(held.contactId, choices) }));
    return true;
  };

  const handleStartTimeChange = (nextStartTime: string) => {
    const previousSuggestedEndTime = addHour(typedStart);
    setTypedStart(nextStartTime);

    if (!typedEnd || typedEnd === previousSuggestedEndTime) {
      setTypedEnd(addHour(nextStartTime));
    }
  };

  return (
    <PageContainer size="reading">
      <GoogleMapsScript />
      <PageHeader
        title="Add event"
        subtitle={`Posting to ${groupName}`}
        backHref={calendarHref}
        backLabel="Back to Calendar"
      />
      <Card>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            <RequiredLegend />

            <div className="space-y-2">
              <Label htmlFor="title" className="text-lg" required>Title</Label>
              <Input id="title" name="title" required defaultValue={from?.title} className="text-lg" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description" className="text-lg">Description</Label>
              <Textarea id="description" name="description" rows={4} defaultValue={from?.description ?? undefined} className="text-lg" />
            </div>

            <CoverPhotoField value={cover} onChange={setCover} />

            <div className="space-y-2">
              <Label htmlFor="location" className="text-lg">Location</Label>
              <LocationInput
                id="location"
                name="location"
                value={location}
                onChange={setLocation}
              />
            </div>

            <GettingThereFields
              value={gettingThere}
              onChange={setGettingThere}
              choices={contactChoices}
              repeats={isRecurring}
            />

            {copiedTimes ? (
              <CopyTimeFields
                value={copiedTimes}
                onChange={(next) => {
                  setCopiedTimes(next);
                  if (next.date) clearError("start_time");
                  clearError("end_time");
                }}
                timeZone={timeZone}
                startError={errors.start_time}
                endError={errors.end_time}
              />
            ) : (
              <EventTimeFields
                startTime={startTime}
                endTime={endTime}
                onStartTimeChange={handleStartTimeChange}
                onEndTimeChange={(value) => {
                  setTypedEnd(value);
                  clearError("end_time");
                }}
                timeZone={timeZone}
                endError={errors.end_time}
              />
            )}

            <div className="flex items-center gap-3">
              <Switch
                id="is_rsvp_enabled"
                checked={isRsvpEnabled}
                onCheckedChange={setIsRsvpEnabled}
              />
              <Label htmlFor="is_rsvp_enabled" className="text-lg">Ask for RSVPs</Label>
            </div>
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
                repeats={isRecurring}
                errors={errors}
              />
            )}
            {isRsvpEnabled && (
              <QuestionsSection
                questions={questions}
                onChange={(next) => {
                  setQuestions(next);
                  setEmptyQuestions((held) => stillEmpty(held, next));
                }}
                foodNeeds={asksFoodNeeds}
                onFoodNeedsChange={setAsksFoodNeeds}
                errors={emptyQuestions}
              />
            )}
            <ShowAsHostField checked={showAsHost} onChange={setShowAsHost} />
            {copy && (
              <>
                <CoHostsField
                  groupId={groupId}
                  makerId={copy.viewerId}
                  coHosts={coHosts}
                  onAdd={async (person) => {
                    setCoHosts((held) => [...held.filter((h) => h.id !== person.id), { id: person.id, person }]);
                    return true;
                  }}
                  onRemove={removeCoHost}
                  canChange
                />
                <CopiedItems items={copy.items} />
              </>
            )}

            <ReminderField
              value={reminderDays}
              onChange={setReminderDays}
              groupOff={!groupReminders.enabled}
              hasReplyBy={isRsvpEnabled && !isRecurring && spots.replyBy !== ""}
            />

            <div className="space-y-4 rounded-2xl border border-border bg-background p-4">
              <div className="flex items-center gap-3">
                <Switch
                  id="is_recurring"
                  checked={isRecurring}
                  onCheckedChange={setIsRecurring}
                />
                <div>
                  <Label htmlFor="is_recurring" className="text-lg">Repeats</Label>
                  <p className="text-base text-muted-foreground">
                    Repeat this event on a schedule.
                  </p>
                </div>
              </div>

              {isRecurring && (
                <>
                  <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-4 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="space-y-2">
                      <Label htmlFor="recurrence_interval" className="text-lg">{EVERY_LABEL}</Label>
                      <Input
                        id="recurrence_interval"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={recurrenceEvery}
                        onChange={(e) => {
                          setRecurrenceEvery(e.target.value);
                          clearError("recurrence_interval");
                        }}
                        className="text-lg"
                        {...invalidFieldProps("recurrence_interval", errors.recurrence_interval)}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="recurrence_frequency" className="text-lg">How often</Label>
                      <Select
                        items={RECURRENCE_ITEMS}
                        value={recurrenceFrequency}
                        onValueChange={(value) => setRecurrenceFrequency((value ?? "weekly") as RecurrenceFrequency)}
                      >
                        <SelectTrigger id="recurrence_frequency" className="w-full text-lg">
                          <SelectValue>{RECURRENCE_LABELS[recurrenceFrequency]}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {RECURRENCE_ITEMS.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* On a narrow screen Ends wraps below the message, which stays under Every. */}
                    <div className="order-last col-span-full space-y-2 sm:order-none sm:col-span-1">
                      <Label htmlFor="recurrence_end_mode" className="text-lg">Ends</Label>
                      <Select
                        items={END_MODE_ITEMS}
                        value={recurrenceEndMode}
                        onValueChange={(value) => setRecurrenceEndMode((value ?? "never") as RecurrenceEndMode)}
                      >
                        <SelectTrigger id="recurrence_end_mode" className="w-full text-lg">
                          <SelectValue>{END_MODE_LABELS[recurrenceEndMode]}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {END_MODE_ITEMS.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {errors.recurrence_interval ? (
                      <div className="col-span-full sm:order-last">
                        <FieldError fieldId="recurrence_interval" message={errors.recurrence_interval} />
                      </div>
                    ) : repeatsWords ? (
                      <p className="col-span-full text-base text-muted-foreground sm:order-last" data-testid="repeats-line">
                        {repeatsWords}
                      </p>
                    ) : null}
                  </div>

                  {recurrenceEndMode === "count" && (
                    <div className="space-y-2">
                      <Label htmlFor="recurrence_count" className="text-lg" required>Number of times</Label>
                      <Input
                        id="recurrence_count"
                        type="number"
                        aria-required="true"
                        inputMode="numeric"
                        value={recurrenceCount}
                        onChange={(e) => {
                          setRecurrenceCount(e.target.value);
                          clearError("recurrence_count");
                        }}
                        className="text-lg"
                        {...invalidFieldProps("recurrence_count", errors.recurrence_count)}
                      />
                      <FieldError fieldId="recurrence_count" message={errors.recurrence_count} />
                    </div>
                  )}

                  {recurrenceEndMode === "until" && (
                    <div className="space-y-2">
                      <Label htmlFor="recurrence_until" className="text-lg" required>Repeat until</Label>
                      <Input
                        id="recurrence_until"
                        type="datetime-local"
                        aria-required="true"
                        value={recurrenceUntil}
                        onChange={(e) => {
                          setRecurrenceUntil(e.target.value);
                          clearError("recurrence_until");
                        }}
                        className="text-lg"
                        {...invalidFieldProps("recurrence_until", errors.recurrence_until)}
                      />
                      <FieldError fieldId="recurrence_until" message={errors.recurrence_until} />
                    </div>
                  )}
                </>
              )}
            </div>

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
              isRecurring={isRecurring}
              errors={errors}
            />

            <CalendarSharingFields
              groupSharing={groupSharing}
              own={ownSharing}
              onChange={setOwnSharing}
              isRecurring={isRecurring}
            />

            <TellGroupField
              checked={tellGroup.on}
              disabled={tellGroup.disabled}
              help={tellGroupHelp(tellGroup, groupName)}
              onChange={setTellGroupChoice}
            />

            <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row">
              <Button type="submit" size="lg" disabled={loading}>
                {loading ? "Saving…" : "Save event"}
              </Button>
              <Button
                size="lg"
                variant="outline"
                nativeButton={false}
                render={<Link href={calendarHref} />}
              >
                Cancel
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
