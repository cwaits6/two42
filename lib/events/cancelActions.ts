import { cancelCopy, cancelRefusal, removeCopy, restoreCopy, type CancelTarget } from "@/lib/events/cancelled";
import type { Tell } from "@/lib/events/tell";
import { actAndTell } from "@/lib/events/tellActions";
import { logError } from "@/lib/log";
import type { createClient } from "@/lib/supabase/client";

type BrowserClient = ReturnType<typeof createClient>;

/** The event's own row, and the church-zone day when only one date of it is meant. */
export interface CancelSubject {
  eventId: string;
  date: string;
  target: CancelTarget;
}

const ACTIONS = {
  cancel: { fn: "event_cancel", failed: (target: CancelTarget) => cancelCopy(target, "").failed },
  restore: { fn: "event_restore", failed: (target: CancelTarget) => restoreCopy(target).failed },
  remove: { fn: "event_remove_from_calendar", failed: (target: CancelTarget) => removeCopy(target).failed },
} as const;

export type CancelAction = keyof typeof ACTIONS;

export interface CancelResult {
  /** The line to show when it wasn't saved. */
  failure: string | null;
  /** It was saved, and someone who should have been told was not. */
  missed: boolean;
}

/** The database decides who may and until when. With `tell`, people are told once it is saved. */
export async function runCancelAction(
  supabase: BrowserClient,
  action: CancelAction,
  { eventId, date, target }: CancelSubject,
  tell: Tell | null = null,
): Promise<CancelResult> {
  const { fn, failed } = ACTIONS[action];
  if (tell && action !== "remove") {
    const done = await actAndTell({ action, eventId, date: target === "date" ? date : null }, tell);
    return done.ok ? { failure: null, missed: done.missed } : { failure: cancelRefusal(done.code) ?? failed(target), missed: false };
  }
  const { error } = await supabase.rpc(fn, {
    _event_id: eventId,
    ...(target === "date" ? { _occurrence_date: date } : {}),
  });
  if (!error) return { failure: null, missed: false };
  logError("Failed to cancel, restore or remove an event", error, { step: action, ids: { event: eventId } });
  return { failure: cancelRefusal(error.code) ?? failed(target), missed: false };
}
