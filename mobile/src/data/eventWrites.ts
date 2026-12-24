import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import type { CancelledDateRow, DateOnlyRow, EventUpdate, NewEvent } from "@/screens/calendar/eventFormRows";
import { cancelRefusal } from "@/shared/cancelled";
import { groupSharing, type CalendarSharing } from "@/shared/calendarSharing";
import { failureMessage } from "@/shared/errorCopy";
import { GROUP_REMINDERS_DEFAULT, type GroupReminders } from "@/shared/eventReminders";
import { GROUP_DEFAULT_COLOR } from "@/shared/groups";
import { DELETE_QUESTION_FAILED, QUESTION_COLUMNS, questionArgs, questionsFrom, questionsStale, type EventQuestion, type QuestionRow } from "@/shared/questions";

import { ReadError, type WriteResult } from "./backend";
import { cancelledSaveLine } from "./cancelledEvents";
import type { EditableEvent } from "./eventColumns";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar";
const EDIT_ROUTE = "/g/[groupId]/calendar/[id]/edit";

export const EDITABLE_EVENT_COLUMNS =
  "id, group_id, title, description, location, start_time, end_time, calendar_id, is_rsvp_enabled, show_attendee_list, recurrence_frequency, recurrence_interval, recurrence_end_mode, recurrence_count, recurrence_until, series_id, series_occurrence_date, series_home_date, is_cancelled, date_cancelled_at, cancel_placeholder, cancel_hidden, event_cancelled_at, event_cancel_shown_until, meeting_url, meeting_id, meeting_passcode, meeting_show_on_dashboard, meeting_lead_minutes, reminder_days_before, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, chat_enabled, spot_limit, reply_by, calendar_meeting_details, calendar_event_notes, calendar_event_location";

/** What Add event and Edit event read of the group's settings; `sharing` is null when they couldn't be read. */
export type EventFormSettings = { sharing: CalendarSharing | null; reminders: GroupReminders };

export type EventAdded = { ok: true; id: string } | { ok: false; message: string };

/** What an event asks with an answer, and which of it someone has answered. */
export type EventQuestionsRead = { asked: EventQuestion[]; answeredIds: string[] };

/** `stale` marks questions that changed since the form read them, so it reads them again. */
export type QuestionsSaved = { ok: true } | { ok: false; message: string; stale: boolean };

/** Adding, editing and deleting events, each made as the signed-in member, the same rows the web writes. */
export type EventWritesBackend = {
  /** The group's calendar subscription and reminder settings; the form still opens without them. */
  eventFormSettings(viewer: Viewer, groupId: string): Promise<EventFormSettings>;
  /** The stored row Edit event starts from; null when the group has no such event. */
  eventForEdit(viewer: Viewer, groupId: string, eventId: string): Promise<EditableEvent | null>;
  /** The questions of a one-off or a series; a moved date has none of its own. Throws when they couldn't be read. */
  eventQuestions(viewer: Viewer, eventId: string): Promise<EventQuestionsRead>;
  /**
   * Adds the event with its questions to the group's calendar, all or none, adding the calendar first for
   * a group that has none. Adding the same id again, after a dropped connection, changes that event.
   */
  addEvent(viewer: Viewer, group: { groupId: string; name: string }, event: NewEvent, questions: readonly EventQuestion[]): Promise<EventAdded>;
  /** Saves the questions as the form holds them, deleting those of `stored`, which it started from, that it no longer does. */
  saveEventQuestions(
    viewer: Viewer,
    eventId: string,
    questions: readonly EventQuestion[],
    stored: readonly EventQuestion[],
  ): Promise<QuestionsSaved>;
  /** Deletes a question with every answer to it. */
  deleteEventQuestion(viewer: Viewer, eventId: string, questionId: string): Promise<WriteResult>;
  /** Saves a one-off, every date of a series, or a date already moved on its own. */
  saveEvent(viewer: Viewer, groupId: string, eventId: string, update: EventUpdate): Promise<WriteResult>;
  /** Saves one date of a series as a row of its own. */
  saveEventDate(viewer: Viewer, row: DateOnlyRow): Promise<WriteResult>;
  /** Deletes one date of a series. */
  cancelEventDate(viewer: Viewer, row: CancelledDateRow): Promise<WriteResult>;
  /** Deletes a date already moved on its own, keeping it out of its series as a cancelled row. */
  cancelMovedDate(viewer: Viewer, groupId: string, eventId: string): Promise<WriteResult>;
  /** Deletes a one-off, or a series and every date that hangs off it. */
  deleteEvent(viewer: Viewer, groupId: string, eventId: string): Promise<WriteResult>;
};

type Written = { data: unknown; error: unknown };

/** A filtered write that matched no row reports no error, so it counts as a failure here, as on the web. */
const landed = (written: Written) => !written.error && Array.isArray(written.data) && written.data.length > 0;

function refused(written: Written, step: string, action: string, ids?: Record<string, string>): { ok: false; message: string } {
  logError("Event write failed", written.error ?? { code: "no_rows" }, { route: ROUTE, step, ids });
  const code = (written.error as { code?: string } | null)?.code;
  return { ok: false, message: cancelRefusal(code) ?? failureMessage(action) };
}

export async function readEventFormSettings(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<EventFormSettings> {
  const { data, error } = await client
    .from("group_settings")
    .select("calendar_meeting_details, calendar_event_notes, calendar_event_location, event_reminders_enabled, event_reminder_default_days")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .maybeSingle();
  if (error) {
    logWarn("Group settings read failed", error, { route: ROUTE, step: "group_settings" });
    return { sharing: null, reminders: GROUP_REMINDERS_DEFAULT };
  }
  const row = (data ?? {}) as Partial<Record<string, boolean | number | null>>;
  return {
    sharing: groupSharing({
      calendar_meeting_details: (row.calendar_meeting_details as boolean | null) ?? true,
      calendar_event_notes: (row.calendar_event_notes as boolean | null) ?? true,
      calendar_event_location: (row.calendar_event_location as boolean | null) ?? true,
    }),
    reminders: {
      enabled: (row.event_reminders_enabled as boolean | null) ?? true,
      defaultDays: (row.event_reminder_default_days as number | null) ?? 1,
    },
  };
}

export async function readEventForEdit(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
): Promise<EditableEvent | null> {
  const { data, error } = await client
    .from("events")
    .select(EDITABLE_EVENT_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw new ReadError(logError("Failed to load the event to edit", error, { route: EDIT_ROUTE, step: "events" }));
  return (data as EditableEvent | null) ?? null;
}

export async function readEventQuestions(client: SupabaseClient, viewer: Viewer, eventId: string): Promise<EventQuestionsRead> {
  const [asked, answered] = await Promise.all([
    client.from("event_questions").select(QUESTION_COLUMNS).eq("org_id", viewer.orgId).eq("event_id", eventId),
    client.rpc("event_answered_questions", { _event_id: eventId }),
  ]);
  const error = asked.error ?? answered.error;
  if (error) {
    throw new ReadError(logError("Event questions read failed", error, { route: EDIT_ROUTE, step: "event_questions", ids: { event: eventId } }));
  }
  return { asked: questionsFrom((asked.data ?? []) as QuestionRow[]), answeredIds: (answered.data ?? []) as string[] };
}

/**
 * The group's one calendar, the earliest by created_at, added only when the lookup confirmed the
 * group has none; null when either fails, so a failed lookup never adds a second one.
 */
async function ensureGroupCalendar(client: SupabaseClient, viewer: Viewer, groupId: string, name: string): Promise<string | null> {
  const found = await client
    .from("event_calendars")
    .select("id")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .order("created_at")
    .order("id")
    .limit(1)
    .maybeSingle();
  if (found.error) {
    logError("Failed to load the group calendar for group", found.error, { route: ROUTE, step: "event_calendars", ids: { group: groupId } });
    return null;
  }
  if (found.data) return (found.data as { id: string }).id;
  const added = await client
    .from("event_calendars")
    .insert({ org_id: viewer.orgId, group_id: groupId, name, color: GROUP_DEFAULT_COLOR })
    .select("id")
    .single();
  if (added.error || !added.data) {
    logError("Failed to create the calendar for group", added.error ?? { code: "no_rows" }, {
      route: ROUTE,
      step: "event_calendars",
      ids: { group: groupId },
    });
    return null;
  }
  return (added.data as { id: string }).id;
}

export async function addEvent(
  client: SupabaseClient,
  viewer: Viewer,
  group: { groupId: string; name: string },
  event: NewEvent,
  questions: readonly EventQuestion[],
): Promise<EventAdded> {
  const action = "add the event";
  const calendarId = await ensureGroupCalendar(client, viewer, group.groupId, group.name);
  if (!calendarId) return { ok: false, message: failureMessage(action) };
  const { error } = await client.rpc("event_add", {
    _event: { ...event, group_id: group.groupId, calendar_id: calendarId, created_by: viewer.userId },
    _questions: questionArgs(questions, [])._questions,
  });
  return error ? refused({ data: null, error }, "event_add", action, { event: event.id }) : { ok: true, id: event.id };
}

export async function saveEventQuestions(
  client: SupabaseClient,
  eventId: string,
  questions: readonly EventQuestion[],
  stored: readonly EventQuestion[],
): Promise<QuestionsSaved> {
  const { error } = await client.rpc("event_questions_save", { _event_id: eventId, ...questionArgs(questions, stored) });
  if (!error) return { ok: true };
  return {
    ...refused({ data: null, error }, "event_questions_save", "save the event", { event: eventId }),
    stale: questionsStale(error.code),
  };
}

export async function deleteEventQuestion(client: SupabaseClient, viewer: Viewer, eventId: string, questionId: string): Promise<WriteResult> {
  const written = await client
    .from("event_questions")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("id", questionId)
    .eq("event_id", eventId)
    .select("id");
  if (landed(written)) return { ok: true };
  logError("Failed to delete a question", written.error ?? { code: "no_rows" }, { route: EDIT_ROUTE, ids: { event: eventId } });
  return { ok: false, message: DELETE_QUESTION_FAILED };
}

export async function saveEvent(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  update: EventUpdate,
): Promise<WriteResult> {
  const written = await client
    .from("events")
    .update(update)
    .eq("org_id", viewer.orgId)
    .eq("id", eventId)
    .eq("group_id", groupId)
    .select("id");
  if (landed(written)) return { ok: true };
  const failure = refused(written, "events", "save the event", { event: eventId });
  const cancelled = written.error ? null : await cancelledSaveLine(client, viewer, groupId, eventId);
  return cancelled ? { ok: false, message: cancelled } : failure;
}

export async function saveEventDate(client: SupabaseClient, viewer: Viewer, row: DateOnlyRow): Promise<WriteResult> {
  const written = await client
    .from("events")
    .insert({ ...row, created_by: viewer.userId })
    .select("id");
  return landed(written) ? { ok: true } : refused(written, "events", "save this date", { event: row.series_id });
}

export async function cancelEventDate(client: SupabaseClient, viewer: Viewer, row: CancelledDateRow): Promise<WriteResult> {
  const written = await client
    .from("events")
    .insert({ ...row, created_by: viewer.userId })
    .select("id");
  return landed(written) ? { ok: true } : refused(written, "events", "delete this date", { event: row.series_id });
}

export async function cancelMovedDate(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string): Promise<WriteResult> {
  const written = await client
    .from("events")
    .update({ is_cancelled: true })
    .eq("org_id", viewer.orgId)
    .eq("id", eventId)
    .eq("group_id", groupId)
    .not("series_id", "is", null)
    .select("id");
  return landed(written) ? { ok: true } : refused(written, "events", "delete this date", { event: eventId });
}

export async function deleteEvent(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string): Promise<WriteResult> {
  const written = await client
    .from("events")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("id", eventId)
    .eq("group_id", groupId)
    .select("id");
  return landed(written) ? { ok: true } : refused(written, "events", "delete the event", { event: eventId });
}

export function createSupabaseEventWrites(client: SupabaseClient): EventWritesBackend {
  return {
    eventFormSettings: (viewer, groupId) => readEventFormSettings(client, viewer, groupId),
    eventForEdit: (viewer, groupId, eventId) => readEventForEdit(client, viewer, groupId, eventId),
    eventQuestions: (viewer, eventId) => readEventQuestions(client, viewer, eventId),
    addEvent: (viewer, group, event, questions) => addEvent(client, viewer, group, event, questions),
    saveEventQuestions: (_viewer, eventId, questions, stored) => saveEventQuestions(client, eventId, questions, stored),
    deleteEventQuestion: (viewer, eventId, questionId) => deleteEventQuestion(client, viewer, eventId, questionId),
    saveEvent: (viewer, groupId, eventId, update) => saveEvent(client, viewer, groupId, eventId, update),
    saveEventDate: (viewer, row) => saveEventDate(client, viewer, row),
    cancelEventDate: (viewer, row) => cancelEventDate(client, viewer, row),
    cancelMovedDate: (viewer, groupId, eventId) => cancelMovedDate(client, viewer, groupId, eventId),
    deleteEvent: (viewer, groupId, eventId) => deleteEvent(client, viewer, groupId, eventId),
  };
}
