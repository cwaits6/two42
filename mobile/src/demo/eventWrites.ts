import type { WriteResult } from "@/data/backend";
import type { SharingColumns } from "@/data/eventColumns";
import { NOT_CANCELLED } from "@/data/cancelledEvents";
import type { EventWritesBackend } from "@/data/eventWrites";
import type { Event } from "@/data/types";
import type { DateOnlyRow } from "@/screens/calendar/eventFormRows";
import { SHARE_ALL } from "@/shared/calendarSharing";
import { GROUP_REMINDERS_DEFAULT } from "@/shared/eventReminders";
import type { GettingThereValues } from "@/shared/gettingThere";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import { DELETE_QUESTION_FAILED } from "@/shared/questions";
import { dayKey } from "@/shared/zone";

import { demoEditRefusal } from "./cancelledEvents";
import { createDemoEventAnswers, type DemoEventAnswers } from "./eventAnswers";

export type DemoEventWrites = EventWritesBackend & {
  /** Adds the row of one date of a series. */
  addEventDate(row: DateOnlyRow): Promise<WriteResult>;
};

const FOLLOW_GROUP: SharingColumns = { calendar_meeting_details: null, calendar_event_notes: null, calendar_event_location: null };

/**
 * Event writes on the demo's own list, so a flow sees what it added, edited or deleted. A series'
 * moved and cancelled dates are rows of the list, and go with the series, as the database's
 * cascade does. `makers` keeps who made each event added, and `makerHidden` the events whose maker
 * chose not to show as a host.
 */
export function createDemoEventWrites(
  events: Event[],
  makers = new Map<string, string>(),
  answers: DemoEventAnswers = createDemoEventAnswers({ questions: {}, dates: {} }),
  zone = "America/New_York",
  makerHidden = new Set<string>(),
  keepGettingThere: (rootEventId: string, values: Partial<GettingThereValues>) => void = () => {},
): DemoEventWrites {
  const sharing = new Map<string, SharingColumns>();
  let added = 0;
  const base = (fields: Partial<Event> & Pick<Event, "group_id" | "title" | "start_time">): Event => ({
    id: `e1000000-0000-4000-8000-${String(++added).padStart(12, "0")}`,
    description: null,
    location: null,
    end_time: null,
    calendar_id: null,
    is_rsvp_enabled: true,
    show_attendee_list: true,
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    series_home_date: null,
    ...NOT_CANCELLED,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: true,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
    ask_food_needs: false,
    chat_enabled: false,
    spot_limit: null,
    reply_by: null,
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
    ...NO_HEAD_COUNT_SETTINGS,
    ...fields,
  });
  const find = (groupId: string, id: string) => events.findIndex((e) => e.group_id === groupId && e.id === id);
  const columnsOf = <T extends object>(row: T): [Omit<T, keyof SharingColumns>, Partial<SharingColumns>] => {
    const { calendar_meeting_details, calendar_event_notes, calendar_event_location, ...rest } = row as T & Partial<SharingColumns>;
    const own: Partial<SharingColumns> = {};
    for (const [key, value] of [
      ["calendar_meeting_details", calendar_meeting_details],
      ["calendar_event_notes", calendar_event_notes],
      ["calendar_event_location", calendar_event_location],
    ] as const) {
      if (value !== undefined) own[key] = value;
    }
    return [rest as Omit<T, keyof SharingColumns>, own];
  };
  const keepSharing = (id: string, own: Partial<SharingColumns>) => {
    if (Object.keys(own).length > 0) sharing.set(id, { ...(sharing.get(id) ?? FOLLOW_GROUP), ...own });
  };

  return {
    async eventFormSettings() {
      return { sharing: SHARE_ALL, reminders: GROUP_REMINDERS_DEFAULT };
    },

    async eventForEdit(_viewer, groupId, eventId) {
      const event = events[find(groupId, eventId)];
      if (!event) return null;
      return {
        ...event,
        ...(sharing.get(event.id) ?? FOLLOW_GROUP),
        created_by: makers.get(event.id) ?? null,
        show_maker_as_host: !makerHidden.has(event.id),
      };
    },

    async eventQuestions(_viewer, eventId) {
      return answers.read(eventId);
    },

    async saveEventQuestions(_viewer, eventId, questions) {
      const row = events.find((e) => e.id === eventId);
      const refusal = row ? demoEditRefusal(events, row, zone) : null;
      if (refusal) return { ok: false, message: refusal, stale: false };
      if (answers.saveQuestions(eventId, questions)) return { ok: true };
      return { ok: false, message: "Couldn't save the event. Try again.", stale: true };
    },

    async deleteEventQuestion(_viewer, eventId, questionId) {
      return answers.deleteQuestion(eventId, questionId) ? { ok: true } : { ok: false, message: DELETE_QUESTION_FAILED };
    },

    // The fixture sends nothing, so the choice to tell the group is taken and dropped.
    async addEvent(viewer, group, event, questions, _tellGroup) {
      const [{ show_maker_as_host: shown, parking, entrance, accessibility, contact_profile_id, ...row }, own] = columnsOf(event);
      const created = base({ ...row, group_id: group.groupId });
      // The same id again, after a lost answer, changes the event it added.
      const held = events.findIndex((e) => e.id === created.id);
      if (held >= 0) events[held] = created;
      else events.push(created);
      keepGettingThere(created.id, { parking, entrance, accessibility, contact_profile_id });
      makers.set(created.id, viewer.userId);
      if (shown === false) makerHidden.add(created.id);
      else makerHidden.delete(created.id);
      keepSharing(created.id, own);
      answers.saveQuestions(created.id, questions);
      return { ok: true, id: created.id };
    },

    async saveEvent(viewer, groupId, eventId, update) {
      const at = find(groupId, eventId);
      if (at < 0) return { ok: false, message: "Couldn't save the event. Try again." };
      const refusal = demoEditRefusal(events, events[at], zone);
      if (refusal) return { ok: false, message: refusal };
      const [{ show_maker_as_host: shown, ...row }, own] = columnsOf(update);
      if (shown !== undefined && shown === makerHidden.has(eventId)) {
        // As the database does: only the maker changes it, and only on the event's own row.
        if (events[at].series_id || makers.get(eventId) !== viewer.userId) {
          return { ok: false, message: "Couldn't save the event. Try again." };
        }
        if (shown) makerHidden.delete(eventId);
        else makerHidden.add(eventId);
      }
      events[at] = { ...events[at], ...row };
      keepSharing(eventId, own);
      return { ok: true };
    },

    async addEventDate(row) {
      const refusal = demoEditRefusal(events, { ...row, series_occurrence_date: row.series_occurrence_date ?? null }, zone);
      if (refusal) return { ok: false, message: refusal };
      events.push(base(row));
      return { ok: true };
    },

    async cancelEventDate(_viewer, row) {
      const day = dayKey(row.series_occurrence_date ?? row.start_time, zone);
      // A date that was cancelled is deleted in place, so nothing of it is left to restore.
      const held = events.findIndex((e) => e.series_id === row.series_id && !!e.date_cancelled_at && dayKey(e.series_occurrence_date ?? e.start_time, zone) === day);
      if (held >= 0) events.splice(held, 1);
      const root = events.find((e) => e.id === row.series_id);
      events.push(
        base({
          ...row,
          event_cancelled_at: root?.event_cancelled_at ?? null,
          event_cancel_shown_until: root?.event_cancel_shown_until ?? null,
        }),
      );
      return { ok: true };
    },

    async cancelMovedDate(_viewer, groupId, eventId) {
      const at = find(groupId, eventId);
      if (at < 0 || !events[at].series_id) return { ok: false, message: "Couldn't delete this date. Try again." };
      events[at] = { ...events[at], is_cancelled: true, date_cancelled_at: null, cancel_placeholder: false };
      return { ok: true };
    },

    async deleteEvent(_viewer, groupId, eventId) {
      if (find(groupId, eventId) < 0) return { ok: false, message: "Couldn't delete the event. Try again." };
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].id === eventId || events[i].series_id === eventId) events.splice(i, 1);
      }
      return { ok: true };
    },
  };
}
