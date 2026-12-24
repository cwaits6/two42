import { DateTime } from "luxon";

import type { WriteResult } from "@/data/backend";
import { cancelActionFailed, NOT_CANCELLED, type CancelledEventsBackend, type CancelSubject } from "@/data/cancelledEvents";
import type { EventAccess } from "@/data/eventHosts";
import { farFrom, hasDateToCome } from "@/data/eventDate";
import type { Event, Viewer } from "@/data/types";
import { CANCELLED_EDIT, dateState, isCancelledDate, STARTED_EDIT, type CancelledEventRow, type Removal } from "@/shared/cancelled";
import { expandOccurrences } from "@/shared/recurrence";
import { dayKey } from "@/shared/zone";

/** How long a cancelled repeating event stays on the calendar, by the church's clock. */
const SHOWN_DAYS = 28;

const started = (iso: string, now: Date) => Date.parse(iso) <= now.getTime();

/**
 * Cancels, restores and removals on the demo's own list, by the rules the database keeps. Dates that pass
 * while an event is cancelled are left out: a run of the demo is too short for one to.
 */
export function createDemoCancelledEvents({
  events,
  zone,
  access,
  groupIds,
}: {
  events: Event[];
  zone: string;
  access: (viewer: Viewer, groupId: string, eventId: string) => Promise<EventAccess>;
  /** The groups the signed-in person is in. */
  groupIds: () => string[];
}) {
  const removed = new Map<string, Removal[]>();
  const rootOf = (eventId: string) => events.find((e) => e.id === eventId && !e.series_id);
  const datesOf = (eventId: string) => events.filter((e) => e.series_id === eventId);
  const dayOf = (row: Event) => dayKey(row.series_occurrence_date ?? row.start_time, zone);
  const removals = (viewer: Pick<Viewer, "userId">): Removal[] => removed.get(viewer.userId) ?? [];
  const put = (row: Event, marks: Partial<Event>) => {
    events[events.indexOf(row)] = { ...row, ...marks };
  };
  /** The date of a repeating event on `day`: its own row, or the series' date with no row yet. */
  const dateOn = (root: Event, day: string): { row: Event | null; date: Event } | null => {
    const row = datesOf(root.id).find((e) => dayOf(e) === day);
    if (row) return { row, date: row };
    const from = DateTime.fromISO(day, { zone });
    const date = expandOccurrences(root, zone, undefined, from.plus({ days: 1 }).toJSDate(), from.toJSDate()).find((e) => dayKey(e.start_time, zone) === day);
    return date ? { row: null, date } : null;
  };

  const endRemovals = (eventId: string, day: string | null) => {
    for (const [id, held] of removed) removed.set(id, held.filter((r) => r.event_id !== eventId || (day !== null && r.occurrence_date !== day)));
  };

  /** The refusal, or null once it is done. */
  function cancel(root: Event, { target, date: day }: CancelSubject, now: Date): string | null {
    const at = now.toISOString();
    if (root.event_cancelled_at) return CANCELLED_EDIT;
    if (target !== "date") {
      if (!hasDateToCome(root, datesOf(root.id), zone, now)) return STARTED_EDIT;
      const until = root.recurrence_frequency ? DateTime.fromJSDate(now).setZone(zone).plus({ days: SHOWN_DAYS }).toUTC().toISO() : null;
      for (const row of [root, ...datesOf(root.id)]) put(row, { event_cancelled_at: at, event_cancel_shown_until: until });
      return null;
    }
    const found = dateOn(root, day);
    if (!found || dateState(found.date, found.date.start_time) !== "on") return "";
    if (started(found.date.start_time, now)) return STARTED_EDIT;
    const marks = { is_cancelled: true, date_cancelled_at: at };
    if (found.row) put(found.row, marks);
    else {
      events.push({
        ...found.date,
        ...marks,
        // The series' id with the day in the middle, where every id of the demo is the same.
        id: `${root.id.slice(0, 9)}${day.slice(0, 4)}-${day.slice(5).replace("-", "")}${root.id.slice(18)}`,
        series_id: root.id,
        series_occurrence_date: found.date.start_time,
        recurrence_frequency: null,
        recurrence_end_mode: null,
        cancel_placeholder: true,
      });
    }
    return null;
  }

  function restore(root: Event, { target, date: day }: CancelSubject, now: Date): string | null {
    if (target !== "date") {
      if (!root.event_cancelled_at) return "";
      if (!hasDateToCome(root, datesOf(root.id), zone, now)) return STARTED_EDIT;
      for (const row of [root, ...datesOf(root.id)]) put(row, { event_cancelled_at: null, event_cancel_shown_until: null });
      // A date cancelled on its own stays cancelled, and one removed on its own stays removed.
      for (const [id, held] of removed) removed.set(id, held.filter((r) => r.event_id !== root.id || r.occurrence_date !== null));
      return null;
    }
    const row = datesOf(root.id).find((e) => dayOf(e) === day);
    if (!row?.date_cancelled_at || root.event_cancelled_at) return "";
    if (started(row.start_time, now)) return STARTED_EDIT;
    if (row.cancel_placeholder) events.splice(events.indexOf(row), 1);
    else put(row, NOT_CANCELLED);
    endRemovals(root.id, day);
    return null;
  }

  const backend: CancelledEventsBackend = {
    async changeCancelled(viewer, action, subject): Promise<WriteResult> {
      const refused = (message: string): WriteResult => ({ ok: false, message: message || cancelActionFailed(action, subject.target) });
      const root = rootOf(subject.eventId);
      if (!root) return refused("");
      if (action === "remove") {
        const occurrence_date = subject.target === "date" ? subject.date : null;
        removed.set(viewer.userId, [...removals(viewer), { event_id: root.id, occurrence_date }]);
        return { ok: true };
      }
      if (!(await access(viewer, root.group_id, root.id)).canEdit) return refused("");
      const refusal = (action === "cancel" ? cancel : restore)(root, subject, new Date());
      return refusal === null ? { ok: true } : refused(refusal);
    },

    async cancelledEvents(viewer, groupId) {
      const now = new Date();
      const inGroups = groupId ? [groupId] : groupIds();
      const rows: CancelledEventRow[] = [];
      for (const root of events.filter((e) => !e.series_id && inGroups.includes(e.group_id))) {
        if (!(await access(viewer, root.group_id, root.id)).canEdit) continue;
        const base = { event_id: root.id, group_id: root.group_id, title: root.title };
        const dates = datesOf(root.id);
        if (root.event_cancelled_at) {
          if (!root.recurrence_frequency) {
            if (!started(root.start_time, now)) rows.push({ ...base, occurrence_date: null, starts_at: root.start_time, is_every_date: false });
            continue;
          }
          const own = expandOccurrences({ ...root, ...NOT_CANCELLED }, zone, new Set(dates.map(dayOf)), farFrom(now), now);
          const next = [...own, ...dates.filter((e) => dateState(e, e.start_time) !== "deleted")]
            .filter((e) => !started(e.start_time, now))
            .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))[0];
          if (next) rows.push({ ...base, occurrence_date: dayOf(next), starts_at: next.start_time, is_every_date: true });
          continue;
        }
        for (const date of dates) {
          if (date.date_cancelled_at && !started(date.start_time, now)) {
            rows.push({ ...base, title: date.title, occurrence_date: dayOf(date), starts_at: date.start_time, is_every_date: false });
          }
        }
      }
      return rows.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    },

    async editIsCancelled(_viewer, groupId, eventId, occurrence) {
      const row = events.find((e) => e.group_id === groupId && e.id === eventId);
      if (!row) return false;
      if (row.event_cancelled_at || row.date_cancelled_at) return true;
      if (!row.recurrence_frequency || !occurrence) return false;
      const day = dayKey(occurrence, zone);
      return datesOf(row.id).some((e) => e.date_cancelled_at && dayOf(e) === day);
    },
  };

  return {
    backend,
    removals,
    /** Whether the date takes no answers and no edit. */
    isCancelled: (e: Event) => {
      const row = events.find((held) => held.id === e.id) ?? e;
      const root = e.series_id ? rootOf(e.series_id) : row;
      const day = dayOf(e);
      const own = root ? datesOf(root.id).find((date) => dayOf(date) === day) : undefined;
      const marks = own ?? { ...row, event_cancelled_at: root?.event_cancelled_at ?? null };
      return isCancelledDate(dateState(marks, e.start_time));
    },
    /** The account was deleted. */
    forget: (id: string) => removed.delete(id),
  };
}

/** What stops an edit of `row` on the demo's list, or null. The database refuses the same ones. */
export function demoEditRefusal(events: readonly Event[], row: Pick<Event, "series_id" | "series_occurrence_date" | "start_time"> & { id?: string }, zone: string, now = new Date()): string | null {
  const own = events.find((e) => e.id === row.id);
  const root = events.find((e) => e.id === (row.series_id ?? row.id));
  if (root?.event_cancelled_at) {
    return hasDateToCome(root, events.filter((e) => e.series_id === root.id), zone, now) ? CANCELLED_EDIT : STARTED_EDIT;
  }
  const day = row.series_id ? dayKey(row.series_occurrence_date ?? row.start_time, zone) : null;
  const held = own?.date_cancelled_at
    ? own
    : events.find((e) => day !== null && e.series_id === row.series_id && !!e.date_cancelled_at && dayKey(e.series_occurrence_date ?? e.start_time, zone) === day);
  return held ? (started(held.start_time, now) ? STARTED_EDIT : CANCELLED_EDIT) : null;
}
