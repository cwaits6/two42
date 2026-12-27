import { DateTime } from "luxon";

import type { EditableEvent, SharingColumns } from "@/data/eventColumns";
import type { EventCopySource } from "@/data/eventCopy";
import type { Event } from "@/data/types";
import { eventSharing, hasOwnSharing, SHARE_ALL, sharingColumns, type CalendarSharing } from "@/shared/calendarSharing";
import { CHOOSE_DATE, copyContactChoices, copyEnd, copyEndValue, copyStartValue, copyTimes, withCopyEnd, withCopyStart, type ClockTime, type CopyTimes } from "@/shared/copyEvent";
import { addHour, isValidEndTime } from "@/shared/datetimeLocal";
import { chatColumn, type EventChatForm } from "@/shared/eventChat";
import type { GroupReminders } from "@/shared/eventReminders";
import { nextWholeHour } from "@/shared/eventTimes";
import { chosenContact, NO_GETTING_THERE, type ContactPerson, type GettingThereValues } from "@/shared/gettingThere";
import { NO_HEAD_COUNT_SETTINGS, type HeadCountSettings } from "@/shared/headCounts";
import { meetingFieldErrors } from "@/shared/meetingFields";
import { questionsChanged, type EventQuestion } from "@/shared/questions";
import { occurrenceEndTime } from "@/shared/recurrence";
import { EVERY_ERROR, EVERY_START, everyNumber } from "@/shared/repeatEvery";
import { NO_SPOT_DRAFT, spotColumns, spotDraftOf, spotErrors, type SpotDraft, type SpotSettings } from "@/shared/spots";
import { isoToLocalInput, localToUTCISO, localToUTCISOAfter } from "@/shared/zone";

export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";
export type RecurrenceEndMode = "never" | "count" | "until";

export const RECURRENCE_LABELS: Record<RecurrenceFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export const END_MODE_LABELS: Record<RecurrenceEndMode, string> = {
  never: "Never",
  count: "After a number of times",
  until: "On a date",
};

/** The form as typed. Times are datetime-local values on the church's clock, as on the web; "" for none. */
export type EventFormValues = {
  title: string;
  description: string;
  location: string;
  parking: string;
  entrance: string;
  accessibility: string;
  /** The contact on the day; null is "No contact". */
  contactId: string | null;
  start: string;
  end: string;
  /** What a copy's start and end are made from, whose times of day are known before its dates; none on any other form. */
  copied?: CopyTimes;
  rsvp: boolean;
  /** The group sees who's coming, not only how many. */
  showAttendees: boolean;
  /** "Hosted by" names the person who made the event; only theirs to change. */
  showAsHost: boolean;
  repeats: boolean;
  /** The number of days, weeks, months or years between two dates, as typed. */
  every: string;
  frequency: RecurrenceFrequency;
  endMode: RecurrenceEndMode;
  count: string;
  until: string;
  meetingUrl: string;
  meetingId: string;
  passcode: string;
  showOnHome: boolean;
  leadMinutes: string;
  ownSharing: CalendarSharing | null;
  reminderDays: number;
  headCounts: HeadCountSettings;
  foodNeeds: boolean;
  chat: boolean;
  spots: SpotDraft;
  questions: EventQuestion[];
  /** "Tell the group" on Add event: the person's own choice, null until they touch the switch. Never a column. */
  tellGroup: boolean | null;
};

export type EventFormErrors = {
  title?: string;
  start_time?: string;
  end_time?: string;
  recurrence_interval?: string;
  recurrence_count?: string;
  recurrence_until?: string;
  meeting_url?: string;
  spot_limit?: string;
  reply_by?: string;
};

const NO_SPOT_SETTINGS: SpotSettings = { spot_limit: null, reply_by: null };

/** What Add event starts with; `date` ("YYYY-MM-DD") starts it at 9:00 that day, as the web's ?date= does. */
export function newEventValues(zone: string, reminders: GroupReminders, date?: string | null, now?: Date): EventFormValues {
  const start = date ? `${date.split("T")[0]}T09:00` : nextWholeHour(zone, now);
  return {
    title: "",
    description: "",
    location: "",
    parking: "",
    entrance: "",
    accessibility: "",
    contactId: null,
    start,
    end: addHour(start),
    rsvp: true,
    showAttendees: true,
    showAsHost: true,
    repeats: false,
    every: EVERY_START,
    frequency: "weekly",
    endMode: "never",
    count: "4",
    until: "",
    meetingUrl: "",
    meetingId: "",
    passcode: "",
    showOnHome: true,
    leadMinutes: "15",
    ownSharing: null,
    reminderDays: reminders.defaultDays,
    headCounts: NO_HEAD_COUNT_SETTINGS,
    foodNeeds: false,
    chat: false,
    spots: NO_SPOT_DRAFT,
    questions: [],
    tellGroup: null,
  };
}

/** The start and end as loaded: the date's own when the form was opened for one date of a series. */
export function loadedTimes(event: Event, occurrence: string | null, zone: string): { start: string; end: string } {
  if (occurrence) {
    const occurrenceEnd = occurrenceEndTime(event, occurrence);
    return {
      start: isoToLocalInput(occurrence, zone),
      end: occurrenceEnd ? isoToLocalInput(occurrenceEnd, zone) : "",
    };
  }
  return {
    start: isoToLocalInput(event.start_time, zone),
    end: event.end_time ? isoToLocalInput(event.end_time, zone) : "",
  };
}

const headCountSettings = (event: HeadCountSettings): HeadCountSettings => ({
  ask_head_counts: event.ask_head_counts,
  allow_others: event.allow_others,
  others_limit: event.others_limit,
  ask_childcare: event.ask_childcare,
});

/** What Edit event starts with, from the stored row, its questions and its event's "Getting there". */
export function editEventValues(
  event: EditableEvent,
  loaded: { start: string; end: string },
  groupSharing: CalendarSharing | null,
  zone: string,
  questions: EventQuestion[] = [],
  there: GettingThereValues = NO_GETTING_THERE,
): EventFormValues {
  return {
    title: event.title,
    description: event.description ?? "",
    location: event.location ?? "",
    parking: there.parking ?? "",
    entrance: there.entrance ?? "",
    accessibility: there.accessibility ?? "",
    contactId: there.contact_profile_id,
    start: loaded.start,
    end: isValidEndTime(loaded.start, loaded.end) ? loaded.end : addHour(loaded.start),
    rsvp: event.is_rsvp_enabled ?? true,
    showAttendees: event.show_attendee_list,
    showAsHost: event.show_maker_as_host ?? true,
    repeats: !!event.recurrence_frequency,
    every: String(event.recurrence_interval ?? 1),
    frequency: event.recurrence_frequency ?? "weekly",
    endMode: event.recurrence_end_mode ?? "never",
    count: String(event.recurrence_count ?? 4),
    until: "",
    meetingUrl: event.meeting_url ?? "",
    meetingId: event.meeting_id ?? "",
    passcode: event.meeting_passcode ?? "",
    showOnHome: event.meeting_show_on_dashboard ?? true,
    leadMinutes: String(event.meeting_lead_minutes ?? 15),
    ownSharing: hasOwnSharing(event) ? eventSharing(groupSharing ?? SHARE_ALL, event) : null,
    reminderDays: event.reminder_days_before,
    headCounts: headCountSettings(event),
    foodNeeds: event.ask_food_needs,
    chat: event.chat_enabled,
    spots: spotDraftOf(event, zone),
    questions,
    tellGroup: null,
  };
}

/** What Add event starts with as a copy: the first event's settings, with every date left empty. */
export function copyEventValues(copy: EventCopySource, zone: string): EventFormValues {
  const { event, there } = copy;
  const copied = copyTimes(event, zone);
  const contact = chosenContact(there.contact_profile_id, copyContactChoices(copy.contactChoices, copy.coHosts));
  return {
    ...editEventValues(event, { start: "", end: "" }, copy.settings.sharing, zone, copy.questions, { ...there, contact_profile_id: contact }),
    start: "",
    end: "",
    copied,
    showAsHost: copy.showAsHost,
    chat: event.chat_enabled && copy.messagesOn,
    spots: { limit: spotDraftOf(event, zone).limit, replyBy: "" },
  };
}

const withCopied = (values: EventFormValues, copied: CopyTimes): EventFormValues => ({
  ...values,
  copied,
  start: copyStartValue(copied),
  end: copyEndValue(copied),
});

/** A copy's start with a new date, time of day or both; an end the host hasn't set follows it. */
export const withCopiedStart = (values: EventFormValues, change: Partial<ClockTime>): EventFormValues =>
  values.copied ? withCopied(values, withCopyStart(values.copied, change)) : values;

/** The same for its end. A day chosen where there was no time of day either ends an hour after the start's. */
export function withCopiedEnd(values: EventFormValues, change: Partial<ClockTime>): EventFormValues {
  const { copied } = values;
  if (!copied) return values;
  if (!change.date || change.clock || copyEnd(copied).clock) return withCopied(values, withCopyEnd(copied, change));
  const [date, clock] = addHour(`${change.date}T${copied.clock}`).split("T");
  // Past midnight only on the start's own day; any other day chosen is kept.
  return withCopied(values, withCopyEnd(copied, { date: change.date === copied.date ? date : change.date, clock }));
}

/** A new start moves an end that still sits at its suggested hour, or one the new start passed. */
export function withStart(values: EventFormValues, start: string, editing: boolean): EventFormValues {
  const suggested = addHour(values.start);
  const follows = !values.end || values.end === suggested || (editing && !isValidEndTime(start, values.end));
  return { ...values, start, end: follows ? addHour(start) : values.end };
}

/** The reply-by a form starts with once it is turned on: a day before the start, or an hour when that has passed. Before the start has a date, the next whole hour. */
export function firstReplyBy(start: string, zone: string, now = new Date()): string {
  if (!start) return nextWholeHour(zone, now);
  const at = DateTime.fromISO(start, { zone: "utc" });
  const local = (value: DateTime) => value.toFormat("yyyy-MM-dd'T'HH:mm");
  const dayBefore = local(at.minus({ days: 1 }));
  return Date.parse(localToUTCISO(dayBefore, zone)) > now.getTime() ? dayBefore : local(at.minus({ hours: 1 }));
}

/** Stands in for a start still to choose, so the other fields are checked all the same. */
const ANY_LATER_START = "9999-12-31T00:00:00.000Z";

const newSpotForm = (values: EventFormValues, zone: string) => ({
  startAt: values.start ? localToUTCISO(values.start, zone) : ANY_LATER_START,
  repeats: values.repeats,
  asks: values.rsvp,
  timeZone: zone,
  stored: NO_SPOT_SETTINGS,
});

/** Add event's checks, with the web's words. */
export function newEventErrors(values: EventFormValues, zone: string): EventFormErrors {
  const found: EventFormErrors = {};
  if (!values.title.trim()) found.title = "Enter a title.";
  if (!values.start) found.start_time = CHOOSE_DATE;
  if (!isValidEndTime(values.start, values.end)) found.end_time = "Enter an end time after the start time.";
  if (values.repeats && everyNumber(values.every) === null) found.recurrence_interval = EVERY_ERROR;
  const count = Number(values.count);
  if (values.repeats && values.endMode === "count" && (!Number.isInteger(count) || count < 2 || count > 999)) {
    found.recurrence_count = "Enter a number from 2 to 999.";
  }
  if (values.repeats && values.endMode === "until") {
    if (!values.until) found.recurrence_until = "Enter the date the event stops repeating.";
    else if (new Date(values.until).getTime() < new Date(values.start).getTime()) {
      found.recurrence_until = "Enter a date on or after the first event.";
    }
  }
  return {
    ...found,
    ...spotErrors(values.spots, newSpotForm(values, zone)),
    ...meetingFieldErrors(values.meetingUrl.trim(), values.meetingId, values.passcode),
  };
}

/** What Edit event was opened from: the stored row, its times as loaded, and its own first start when opened for one date. */
export type EditedFrom = {
  event: Pick<Event, "series_id" | "start_time" | "location" | "recurrence_frequency" | "spot_limit" | "reply_by">;
  loaded: { start: string; end: string };
  zone: string;
  seriesStart: string | null;
};

const editSpotForm = (values: EventFormValues, { event, loaded, zone, seriesStart }: EditedFrom) => ({
  startAt:
    values.start === loaded.start
      ? event.start_time
      : localToUTCISO(seriesStart ? rebase(values.start, loaded.start, seriesStart) : values.start, zone),
  repeats: isSeries(event),
  asks: values.rsvp,
  timeZone: zone,
  stored: event,
});

/** Edit event's checks; one date of a series, or a date moved on its own, saves no meeting or spots, so `from` is null and they aren't checked. */
export function editEventErrors(values: EventFormValues, from: EditedFrom | null): EventFormErrors {
  const found: EventFormErrors = {};
  if (!values.title.trim()) found.title = "Enter a title.";
  if (!isValidEndTime(values.start, values.end)) found.end_time = "Enter an end time after the start time.";
  if (!from) return found;
  return {
    ...found,
    ...spotErrors(values.spots, editSpotForm(values, from)),
    ...meetingFieldErrors(values.meetingUrl.trim(), values.meetingId, values.passcode),
  };
}

export const hasErrors = (errors: EventFormErrors) => Object.values(errors).some(Boolean);

const orNull = (text: string) => text.trim() || null;

/**
 * "Getting there" as the form holds it, in the columns' names. An untouched contact stays as `kept`, so choices
 * read apart from it never clear it; without the choices a changed one can't be checked, so it stays as `kept` too.
 */
export const gettingThereOf = (
  values: Pick<EventFormValues, "parking" | "entrance" | "accessibility" | "contactId">,
  choices: readonly ContactPerson[] | null,
  kept: string | null = null,
): GettingThereValues => ({
  parking: orNull(values.parking),
  entrance: orNull(values.entrance),
  accessibility: orNull(values.accessibility),
  contact_profile_id: choices && values.contactId !== kept ? chosenContact(values.contactId, choices) : kept,
});

/** The events row Add event inserts, field for field as the web's. */
export type EventInsert = {
  title: string;
  description: string | null;
  location: string | null;
  start_time: string;
  end_time: string | null;
  group_id: string;
  calendar_id: string;
  is_rsvp_enabled: boolean;
  show_attendee_list: boolean;
  show_maker_as_host?: boolean;
  created_by: string;
  recurrence_frequency: RecurrenceFrequency | null;
  recurrence_interval: number;
  recurrence_end_mode: RecurrenceEndMode | null;
  recurrence_count: number | null;
  recurrence_until: string | null;
  meeting_url: string | null;
  meeting_id: string | null;
  meeting_passcode: string | null;
  meeting_show_on_dashboard: boolean;
  meeting_lead_minutes: number;
  reminder_days_before: number;
  ask_food_needs: boolean;
  chat_enabled?: boolean;
} & Partial<GettingThereValues> &
  HeadCountSettings &
  SpotSettings &
  SharingColumns;

/**
 * The row before the group's calendar is known: the backend looks it up, or adds it for a group
 * that has none, and sets `calendar_id` and `created_by` as the web does.
 */
export type NewEvent = Omit<EventInsert, "calendar_id" | "created_by"> & { id: string };

/** What decides, on the form as it stands, whether the event can have a chat. */
export const chatForm = (
  values: Pick<EventFormValues, "rsvp" | "showAttendees">,
  { messagesOn, repeats, oneDate }: Pick<EventChatForm, "messagesOn" | "repeats" | "oneDate">,
): EventChatForm => ({ messagesOn, asks: values.rsvp, repeats, oneDate, showsNames: values.showAttendees });

export function newEventRow(
  values: EventFormValues,
  groupId: string,
  zone: string,
  messagesOn = false,
  contactChoices: readonly ContactPerson[] | null = null,
): Omit<NewEvent, "id"> {
  const repeats = values.repeats;
  return {
    title: values.title,
    description: values.description || null,
    location: orNull(values.location),
    ...gettingThereOf(values, contactChoices),
    start_time: localToUTCISO(values.start, zone),
    end_time: values.end ? localToUTCISO(values.end, zone) : null,
    group_id: groupId,
    is_rsvp_enabled: values.rsvp,
    show_attendee_list: values.showAttendees,
    show_maker_as_host: values.showAsHost,
    recurrence_frequency: repeats ? values.frequency : null,
    recurrence_interval: repeats ? (everyNumber(values.every) ?? 1) : 1,
    recurrence_end_mode: repeats ? values.endMode : null,
    recurrence_count: repeats && values.endMode === "count" ? Number(values.count) : null,
    recurrence_until: repeats && values.endMode === "until" ? localToUTCISO(values.until, zone) : null,
    meeting_url: orNull(values.meetingUrl),
    meeting_id: orNull(values.meetingId),
    meeting_passcode: orNull(values.passcode),
    meeting_show_on_dashboard: values.showOnHome,
    meeting_lead_minutes: Number(values.leadMinutes),
    reminder_days_before: values.reminderDays,
    ...values.headCounts,
    ask_food_needs: values.foodNeeds,
    ...chatColumn(values.chat, chatForm(values, { messagesOn, repeats, oneDate: false })),
    ...spotColumns(values.spots, newSpotForm(values, zone)),
    ...sharingColumns(values.ownSharing),
  };
}

/** "Getting there" is never part of it: it is saved to the whole event on its own. */
export type EventUpdate = Partial<Omit<EventInsert, "group_id" | "calendar_id" | "created_by" | keyof GettingThereValues>>;

/** `local` moved by as far as it sits from `from`, onto `onto`; all three are datetime-local values. */
function rebase(local: string, from: string, onto: string): string {
  const at = (value: string) => DateTime.fromISO(value, { zone: "utc" });
  return at(onto).plus(at(local).diff(at(from))).toFormat("yyyy-MM-dd'T'HH:mm");
}

/** The location when the leader changed it, left out otherwise: another host may have changed it since. */
const locationChange = (event: Pick<Event, "location">, values: EventFormValues): { location?: string | null } =>
  orNull(values.location) !== orNull(event.location ?? "") ? { location: orNull(values.location) } : {};

/**
 * Every date of an event, a one-off, or a date already moved on its own. A time the leader left
 * alone keeps its stored instant: read back, an autumn hour that repeats is its first occurrence.
 * Opened for one date, a changed time is moved onto the series' own first date, so the series keeps
 * its first date and its length. What calendar apps get is saved only once the leader changed it,
 * and a moved date follows its series for that, who sees who's coming, the reminder, the online
 * meeting, the head counts, the spot limit and food needs. Whether the maker shows as a host is
 * saved only by the maker, whose loaded choice is `shownAsHost`, and only once they changed it or,
 * with `hostSent`, once a failed save sent it: that save may have landed.
 */
export function eventUpdate(
  event: EditedFrom["event"],
  values: EventFormValues,
  loaded: { start: string; end: string },
  zone: string,
  sharingTouched: boolean,
  seriesStart: string | null = null,
  messagesOn = false,
  shownAsHost: boolean | null = null,
  hostSent = false,
): EventUpdate {
  const stored = (local: string) => localToUTCISO(seriesStart ? rebase(local, loaded.start, seriesStart) : local, zone);
  // An event with no end shows a suggested one, which counts once the start or the end is changed.
  const isEndSuggested = values.start === loaded.start && !isValidEndTime(loaded.start, loaded.end) && values.end === addHour(loaded.start);
  return {
    title: values.title,
    description: values.description || null,
    ...locationChange(event, values),
    ...(values.start !== loaded.start ? { start_time: stored(values.start) } : {}),
    ...(values.end !== loaded.end && !isEndSuggested ? { end_time: values.end ? stored(values.end) : null } : {}),
    is_rsvp_enabled: values.rsvp,
    ...(event.series_id
      ? {}
      : {
          show_attendee_list: values.showAttendees,
          meeting_url: orNull(values.meetingUrl),
          meeting_id: orNull(values.meetingId),
          meeting_passcode: orNull(values.passcode),
          meeting_show_on_dashboard: values.showOnHome,
          meeting_lead_minutes: Number(values.leadMinutes),
          reminder_days_before: values.reminderDays,
          ...values.headCounts,
          ask_food_needs: values.foodNeeds,
          ...chatColumn(values.chat, chatForm(values, { messagesOn, repeats: isSeries(event), oneDate: false })),
          ...spotColumns(values.spots, editSpotForm(values, { event, loaded, zone, seriesStart })),
          ...(sharingTouched ? sharingColumns(values.ownSharing) : {}),
          ...(shownAsHost !== null && (hostSent || values.showAsHost !== shownAsHost) ? { show_maker_as_host: values.showAsHost } : {}),
        }),
  };
}

/** The row that replaces one date of a series. */
export type DateOnlyRow = {
  title: string;
  description: string | null;
  location: string | null;
  start_time: string;
  end_time: string | null;
  group_id: string;
  calendar_id: string | null;
  is_rsvp_enabled: boolean;
  recurrence_frequency: null;
  recurrence_interval: 1;
  recurrence_end_mode: null;
  recurrence_count: null;
  recurrence_until: null;
  series_id: string;
  series_occurrence_date: string;
};

/**
 * The start and end This date only saves, as the web's does, neither when both stay. A time the leader left alone keeps the
 * date's own instant: read back, an autumn hour that repeats is its first occurrence. The hour the form
 * suggests for a date with no later end of its own counts as typed only once the start changes with it.
 */
function dateOnlyTimes(
  series: Event,
  occurrence: string,
  values: Pick<EventFormValues, "start" | "end">,
  zone: string,
): Partial<Pick<DateOnlyRow, "start_time" | "end_time">> {
  const loaded = loadedTimes(series, occurrence, zone);
  const ownEnd = isValidEndTime(loaded.start, loaded.end);
  const shownEnd = ownEnd ? loaded.end : addHour(loaded.start);
  const startChanged = values.start !== loaded.start;
  const endChanged = values.end !== shownEnd;
  const start = startChanged ? localToUTCISO(values.start, zone) : new Date(occurrence).toISOString();
  const storedEnd = occurrenceEndTime(series, occurrence);
  if (!startChanged && !endChanged) return {};
  if (!values.end) return { start_time: start, end_time: null };
  const end = !endChanged && ownEnd && storedEnd ? storedEnd : localToUTCISO(values.end, zone);
  // The form only takes a later end, so an earlier instant is a typed end in an autumn repeat read as its first.
  const later = Date.parse(end) > Date.parse(start) ? end : localToUTCISOAfter(values.end, zone, Date.parse(start));
  return { start_time: start, end_time: later };
}

/** What This date only changes of the date. The database keeps the rest as it is, and what the date had in its series on record. */
export function dateOnlyUpdate(series: Event, occurrence: string, values: EventFormValues, zone: string): EventUpdate {
  return {
    title: values.title,
    description: values.description || null,
    ...locationChange(series, values),
    ...dateOnlyTimes(series, occurrence, values, zone),
    is_rsvp_enabled: values.rsvp,
  };
}

/** The row that removes one date of a series; created_by is set by the backend. */
export type CancelledDateRow = {
  title: string;
  start_time: string;
  end_time: string | null;
  group_id: string;
  calendar_id: string | null;
  series_id: string;
  series_occurrence_date: string;
  is_cancelled: true;
};

export function cancelledDateRow(series: Event, occurrence: string): CancelledDateRow {
  const start = new Date(occurrence).toISOString();
  return {
    title: series.title,
    start_time: start,
    end_time: occurrenceEndTime(series, start),
    group_id: series.group_id,
    calendar_id: series.calendar_id,
    series_id: series.id,
    series_occurrence_date: start,
    is_cancelled: true,
  };
}

/** A date of a repeating series, as opposed to a one-off or a date already moved on its own. */
export const isSeries = (event: Pick<Event, "recurrence_frequency" | "series_id">) =>
  !!event.recurrence_frequency && !event.series_id;

/**
 * What changes for this date only would leave behind: the cover photo, who sees who's coming, whether the maker shows
 * as a host, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions and
 * food needs are saved only for every date.
 */
export function everyDateOnlyChanges(
  event: EditableEvent,
  values: EventFormValues,
  initial: EventFormValues,
  sharingTouched: boolean,
  coverChanged: boolean,
): boolean {
  return (
    coverChanged ||
    values.meetingUrl !== (event.meeting_url ?? "") ||
    values.meetingId !== (event.meeting_id ?? "") ||
    values.passcode !== (event.meeting_passcode ?? "") ||
    values.showOnHome !== initial.showOnHome ||
    values.leadMinutes !== initial.leadMinutes ||
    values.reminderDays !== initial.reminderDays ||
    values.showAttendees !== initial.showAttendees ||
    values.showAsHost !== initial.showAsHost ||
    JSON.stringify(values.headCounts) !== JSON.stringify(initial.headCounts) ||
    values.foodNeeds !== initial.foodNeeds ||
    values.spots.limit !== initial.spots.limit ||
    questionsChanged(values.questions, initial.questions) ||
    sharingTouched
  );
}

/** What the "Repeating event" choice says is left behind; `hasSwitch` is the person who made the event. */
export const everyDateOnlyLine = (hasSwitch: boolean) =>
  `Changes to the cover photo, who can see who’s coming, ${hasSwitch ? "whether you show as a host, " : ""}online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date.`;
