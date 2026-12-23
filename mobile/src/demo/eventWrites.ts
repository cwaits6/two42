import type { SharingColumns } from "@/data/eventColumns";
import type { EventWritesBackend } from "@/data/eventWrites";
import type { Event } from "@/data/types";
import { SHARE_ALL } from "@/shared/calendarSharing";
import { GROUP_REMINDERS_DEFAULT } from "@/shared/eventReminders";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import { DELETE_QUESTION_FAILED } from "@/shared/questions";

import { createDemoEventAnswers, type DemoEventAnswers } from "./eventAnswers";

const FOLLOW_GROUP: SharingColumns = { calendar_meeting_details: null, calendar_event_notes: null, calendar_event_location: null };

/**
 * Event writes on the demo's own list, so a flow sees what it added, edited or deleted. A series'
 * moved and cancelled dates are rows of the list, and go with the series, as the database's
 * cascade does. `makers` keeps who made each event added.
 */
export function createDemoEventWrites(
  events: Event[],
  makers = new Map<string, string>(),
  answers: DemoEventAnswers = createDemoEventAnswers({ questions: {}, dates: {} }),
): EventWritesBackend {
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
    is_cancelled: false,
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
      return event ? { ...event, ...(sharing.get(event.id) ?? FOLLOW_GROUP) } : null;
    },

    async eventQuestions(_viewer, eventId) {
      return answers.read(eventId);
    },

    async saveEventQuestions(_viewer, eventId, questions) {
      if (answers.saveQuestions(eventId, questions)) return { ok: true };
      return { ok: false, message: "Couldn't save the event. Try again.", stale: true };
    },

    async deleteEventQuestion(_viewer, eventId, questionId) {
      return answers.deleteQuestion(eventId, questionId) ? { ok: true } : { ok: false, message: DELETE_QUESTION_FAILED };
    },

    async addEvent(viewer, group, event, questions) {
      const [row, own] = columnsOf(event);
      const created = base({ ...row, group_id: group.groupId });
      events.push(created);
      makers.set(created.id, viewer.userId);
      keepSharing(created.id, own);
      answers.saveQuestions(created.id, questions);
      return { ok: true, id: created.id };
    },

    async saveEvent(_viewer, groupId, eventId, update) {
      const at = find(groupId, eventId);
      if (at < 0) return { ok: false, message: "Couldn't save the event. Try again." };
      const [row, own] = columnsOf(update);
      events[at] = { ...events[at], ...row };
      keepSharing(eventId, own);
      return { ok: true };
    },

    async saveEventDate(_viewer, row) {
      events.push(base(row));
      return { ok: true };
    },

    async cancelEventDate(_viewer, row) {
      events.push(base(row));
      return { ok: true };
    },

    async cancelMovedDate(_viewer, groupId, eventId) {
      const at = find(groupId, eventId);
      if (at < 0 || !events[at].series_id) return { ok: false, message: "Couldn't delete this date. Try again." };
      events[at] = { ...events[at], is_cancelled: true };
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
