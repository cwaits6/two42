import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import {
  cancelCopy,
  cancelRefusal,
  CANCELLED_EDIT,
  removeCopy,
  restoreCopy,
  STARTED_EDIT,
  type CancelledEventRow,
  type CancelTarget,
  type Removal,
} from "@/shared/cancelled";
import type { CancelledNotice } from "@/shared/cancelledNotices";
import { fetchAll } from "@/shared/fetchAll";
import { dayKey } from "@/shared/zone";

import { ReadError, type WriteResult } from "./backend";
import type { Event, Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar";
const READ_PAGE = 500;

/** The marks an event carries that was never cancelled. */
export const NOT_CANCELLED: Pick<
  Event,
  "is_cancelled" | "date_cancelled_at" | "cancel_placeholder" | "cancel_hidden" | "event_cancelled_at" | "event_cancel_shown_until"
> = {
  is_cancelled: false,
  date_cancelled_at: null,
  cancel_placeholder: false,
  cancel_hidden: false,
  event_cancelled_at: null,
  event_cancel_shown_until: null,
};

export type CancelAction = "cancel" | "restore" | "remove";

/** The event's own row, never a date edited on its own, and the church-zone day when only one date of it is meant. */
export type CancelSubject = { eventId: string; date: string; target: CancelTarget };

/** A group's dates that are on, and what Home says about its cancelled ones. */
export type HomeDates = { events: Event[]; notices: CancelledNotice[] };

export type CancelledEventsBackend = {
  /** Cancels or restores an event or one date of it, or takes a cancelled one off the member's own calendar. */
  changeCancelled(viewer: Viewer, action: CancelAction, subject: CancelSubject): Promise<WriteResult>;
  /** What the member can still restore, soonest first, in one group or with null in all of theirs. Throws when it couldn't be read. */
  cancelledEvents(viewer: Viewer, groupId: string | null): Promise<CancelledEventRow[]>;
  /** Whether Edit event may not open: the event is cancelled as a whole, or the date asked for is. */
  editIsCancelled(viewer: Viewer, groupId: string, eventId: string, occurrence: string | null): Promise<boolean>;
};

const ACTIONS: Record<CancelAction, { fn: string; failed: (target: CancelTarget) => string }> = {
  cancel: { fn: "event_cancel", failed: (target) => cancelCopy(target, "").failed },
  restore: { fn: "event_restore", failed: (target) => restoreCopy(target).failed },
  remove: { fn: "event_remove_from_calendar", failed: (target) => removeCopy(target).failed },
};

export const cancelActionFailed = (action: CancelAction, target: CancelTarget) => ACTIONS[action].failed(target);

async function changeCancelled(client: SupabaseClient, action: CancelAction, { eventId, date, target }: CancelSubject): Promise<WriteResult> {
  const { fn, failed } = ACTIONS[action];
  const { error } = await client.rpc(fn, { _event_id: eventId, ...(target === "date" ? { _occurrence_date: date } : {}) });
  if (!error) return { ok: true };
  logError("Event cancel, restore or removal failed", error, { route: `${ROUTE}/[id]`, step: fn, ids: { event: eventId } });
  return { ok: false, message: cancelRefusal(error.code) ?? failed(target) };
}

async function readCancelledEvents(client: SupabaseClient, groupId: string | null): Promise<CancelledEventRow[]> {
  const { data, error } = await fetchAll<CancelledEventRow, PostgrestError>((from, to) =>
    client
      .rpc("cancelled_events", groupId ? { _group_id: groupId } : {})
      .order("starts_at")
      .order("title")
      .order("event_id")
      .order("occurrence_date")
      .range(from, to),
  );
  if (error) throw new ReadError(logError("Cancelled events read failed", error, { route: ROUTE, step: "cancelled_events" }), error);
  return data ?? [];
}

/**
 * What the member took off their own calendar. A failed read hides nothing: a cancelled event they
 * removed then shows again, still marked Cancelled.
 */
export async function readRemovals(client: SupabaseClient, viewer: Viewer): Promise<Removal[]> {
  const removals: Removal[] = [];
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await client
      .from("event_removals")
      .select("event_id, occurrence_date")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", viewer.userId)
      .order("id")
      .range(from, from + READ_PAGE - 1);
    if (error) {
      logError("Removed events read failed", error, { route: ROUTE, step: "event_removals" });
      return [];
    }
    removals.push(...((data ?? []) as Removal[]));
    if (!data || data.length < READ_PAGE) return removals;
  }
}

/**
 * `rows` with the series of each cancelled date that isn't among them: an edit since may have ended the
 * series before the read's window, and the date's link names the series.
 */
export async function withCancelledSeries(client: SupabaseClient, columns: string, viewer: Viewer, groupId: string, rows: Event[]): Promise<Event[]> {
  const held = new Set(rows.map((row) => row.id));
  const missing = [...new Set(rows.flatMap((row) => (row.cancel_placeholder && row.series_id && !held.has(row.series_id) ? [row.series_id] : [])))];
  if (missing.length === 0) return rows;
  const { data, error } = await client.from("events").select(columns).eq("org_id", viewer.orgId).eq("group_id", groupId).in("id", missing);
  if (error) throw new ReadError(logError("Event series read failed", error, { route: ROUTE, step: "events" }), error);
  return [...rows, ...((data ?? []) as unknown as Event[])];
}

type MarkedRow = Pick<Event, "start_time" | "recurrence_frequency" | "date_cancelled_at" | "event_cancelled_at">;

async function readMarks(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string): Promise<{ row: MarkedRow | null; error: unknown }> {
  const { data, error } = await client
    .from("events")
    .select("start_time, recurrence_frequency, date_cancelled_at, event_cancelled_at")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", eventId)
    .maybeSingle();
  return { row: (data as MarkedRow | null) ?? null, error };
}

/**
 * Why a save matched no row, when a cancel is the reason: a co-host's save of a cancelled date is
 * filtered out rather than refused, so it reports no error.
 */
export async function cancelledSaveLine(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string, now = new Date()): Promise<string | null> {
  const { row } = await readMarks(client, viewer, groupId, eventId);
  if (!row || !(row.event_cancelled_at || row.date_cancelled_at)) return null;
  const mayRestore = !!row.recurrence_frequency || Date.parse(row.start_time) > now.getTime();
  return mayRestore ? CANCELLED_EDIT : STARTED_EDIT;
}

async function editIsCancelled(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string, occurrence: string | null): Promise<boolean> {
  const failed = (error: unknown) => new ReadError(logError("Event cancel check failed", error, { route: `${ROUTE}/[id]/edit`, step: "events" }), error);
  const { row, error } = await readMarks(client, viewer, groupId, eventId);
  if (error) throw failed(error);
  if (row?.event_cancelled_at || row?.date_cancelled_at) return true;
  if (!row?.recurrence_frequency || !occurrence) return false;
  const dates = await client
    .from("events")
    .select("start_time, series_occurrence_date")
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("series_id", eventId)
    .not("date_cancelled_at", "is", null);
  if (dates.error) throw failed(dates.error);
  const day = dayKey(occurrence, viewer.timeZone);
  return ((dates.data ?? []) as Pick<Event, "start_time" | "series_occurrence_date">[]).some(
    (date) => dayKey(date.series_occurrence_date ?? date.start_time, viewer.timeZone) === day,
  );
}

export function createSupabaseCancelledEvents(client: SupabaseClient): CancelledEventsBackend {
  return {
    changeCancelled: (_viewer, action, subject) => changeCancelled(client, action, subject),
    cancelledEvents: (_viewer, groupId) => readCancelledEvents(client, groupId),
    editIsCancelled: (viewer, groupId, eventId, occurrence) => editIsCancelled(client, viewer, groupId, eventId, occurrence),
  };
}
