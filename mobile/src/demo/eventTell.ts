import { DateTime } from "luxon";

import type { WriteResult } from "@/data/backend";
import { NOT_CANCELLED, type CancelledEventsBackend } from "@/data/cancelledEvents";
import type { EventAccess } from "@/data/eventHosts";
import type { EventTellBackend } from "@/data/eventTell";
import type { Event, Viewer } from "@/data/types";
import { cancelledDateRow, type EventUpdate } from "@/screens/calendar/eventFormRows";
import { dateState } from "@/shared/cancelled";
import { failureMessage } from "@/shared/errorCopy";
import type { NameParts } from "@/shared/names";
import { expandOccurrences, occurrenceEndTime } from "@/shared/recurrence";
import { needsQuestion, type TellQuestion } from "@/shared/tell";
import { dayKey } from "@/shared/zone";

import type { DemoEventWrites } from "./eventWrites";

/** What a host wrote, and who was told: `date` is null when it was about the whole event. */
export type DemoNote = { eventId: string; date: string | null; by: string; readers: ReadonlySet<string>; note: string; toldAt: string };

/**
 * The choice to tell people, on the demo's own list: it does the action through the demo's own writes,
 * keeps the note for the people it is for, and sends nothing. A household is not looked at.
 */
export function createDemoEventTell({
  events,
  zone,
  access,
  writes,
  cancels,
  answered,
  name,
  notes = [],
}: {
  events: Event[];
  zone: string;
  access: (viewer: Viewer, groupId: string, eventId: string) => Promise<EventAccess>;
  writes: DemoEventWrites;
  cancels: Pick<CancelledEventsBackend, "changeCancelled">;
  /** The people with an account who are Going, waiting or Maybe on a date. */
  answered: (date: Event) => readonly string[];
  name: (profileId: string) => NameParts;
  notes?: DemoNote[];
}): EventTellBackend {
  const dayOf = (row: Event) => dayKey(row.series_occurrence_date ?? row.start_time, zone);
  /** The event's own row, and the day when the question is about one date of it. */
  const subject = ({ eventId, date }: TellQuestion) => {
    const row = events.find((e) => e.id === eventId);
    const root = row?.series_id ? events.find((e) => e.id === row.series_id) : row;
    return row && root ? { root, day: row.series_id ? dayOf(row) : root.recurrence_frequency ? (date ?? null) : null } : null;
  };
  /** The dates it is about that haven't started: one, or every one of the next year. */
  const datesOf = (root: Event, day: string | null): Event[] => {
    const own = events.filter((e) => e.series_id === root.id);
    const now = new Date();
    const from = day ? DateTime.fromISO(day, { zone }).toJSDate() : now;
    const to = DateTime.fromJSDate(from).plus(day ? { days: 1 } : { years: 1 }).toJSDate();
    const pattern = root.recurrence_frequency ? expandOccurrences({ ...root, ...NOT_CANCELLED }, zone, new Set(own.map(dayOf)), to, from) : [root];
    return [...pattern, ...own].filter((e) => (day === null || dayOf(e) === day) && Date.parse(e.start_time) > now.getTime());
  };
  const readersOf = (viewer: Viewer, question: TellQuestion): Set<string> | null => {
    const of = subject(question);
    if (!of) return null;
    const dates = datesOf(of.root, of.day).filter((e) => {
      // A restore of every date leaves one cancelled or deleted on its own as it is.
      if (question.action === "restore") return of.day !== null || !(e.series_id && (e.date_cancelled_at || dateState(e, e.start_time) === "deleted"));
      // A change of every date leaves a date saved on its own as it is.
      if (question.action === "change" && of.day === null && e.series_id) return false;
      return !of.root.event_cancelled_at && dateState(e, e.start_time) === "on";
    });
    if (dates.length === 0) return null;
    return new Set(dates.flatMap((e) => [...answered(e)]).filter((id) => id !== viewer.userId));
  };

  async function act(viewer: Viewer, question: TellQuestion): Promise<WriteResult> {
    const { action, eventId, date } = question;
    const of = subject(question);
    if (!of) return { ok: false, message: "" };
    const { root, day } = of;
    const group = root.group_id;
    const allowed = await access(viewer, group, root.id);
    if (!(action === "delete" ? allowed.canDelete : allowed.canEdit)) return { ok: false, message: "" };
    if (action === "cancel" || action === "restore") {
      return cancels.changeCancelled(viewer, action, { eventId: root.id, date: day ?? "", target: day ? "date" : root.recurrence_frequency ? "series" : "event" });
    }
    const row = events.find((e) => (date ? e.series_id === root.id && dayOf(e) === date : e.id === eventId));
    if (row) {
      if (action === "change") return writes.saveEvent(viewer, group, row.id, question.change as EventUpdate);
      return row.series_id ? writes.cancelMovedDate(viewer, group, row.id) : writes.deleteEvent(viewer, group, row.id);
    }
    const [shown] = day ? datesOf(root, day) : [];
    if (!shown) return { ok: false, message: "" };
    if (action === "delete") return writes.cancelEventDate(viewer, cancelledDateRow(root, shown.start_time));
    return writes.addEventDate({
      title: root.title,
      description: root.description,
      location: root.location,
      start_time: shown.start_time,
      end_time: occurrenceEndTime(root, shown.start_time),
      is_rsvp_enabled: root.is_rsvp_enabled ?? true,
      ...question.change,
      group_id: group,
      calendar_id: root.calendar_id,
      recurrence_frequency: null,
      recurrence_interval: 1,
      recurrence_end_mode: null,
      recurrence_count: null,
      recurrence_until: null,
      series_id: root.id,
      series_occurrence_date: shown.start_time,
    });
  }

  return {
    async checkTell(viewer, question) {
      const row = events.find((e) => e.id === question.eventId);
      if (question.action === "change" && !question.date && row && !needsQuestion(row, question.change ?? {})) return "none";
      const readers = readersOf(viewer, question);
      if (!readers) return "none";
      return readers.size > 0 ? "ask" : "nobody";
    },

    async actAndTell(viewer, question, tell, failed) {
      const of = subject(question);
      const readers = readersOf(viewer, question);
      const done = await act(viewer, question);
      if (!done.ok) return { ok: false, message: done.message || failed };
      if (of && readers?.size && tell.note && question.action !== "delete") {
        notes.push({ eventId: of.root.id, date: of.day, by: viewer.userId, readers, note: tell.note, toldAt: new Date().toISOString() });
      }
      return { ok: true, missed: false };
    },

    async saveEventDate(viewer, eventId, date, change) {
      const done = await act(viewer, { action: "change", eventId, date, change });
      return done.ok ? done : { ok: false, message: done.message || failureMessage("save this date") };
    },

    async hostNotes(viewer, { eventId, date }) {
      return notes
        .map((note, i) => ({ ...note, id: String(i) }))
        .filter((note) => note.eventId === eventId && note.readers.has(viewer.userId) && (note.date === null || note.date === date))
        .sort((a, b) => Date.parse(b.toldAt) - Date.parse(a.toldAt))
        .map(({ id, note, toldAt, by }) => ({ id, note, told_at: toldAt, ...name(by) }));
    },
  };
}
