import { cancelCopy, cancelRefusal, removeCopy, restoreCopy, type CancelTarget } from "@/lib/events/cancelled";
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

/** Null once it is saved; else the line to show. The database decides who may and until when. */
export async function runCancelAction(
  supabase: BrowserClient,
  action: CancelAction,
  { eventId, date, target }: CancelSubject,
): Promise<string | null> {
  const { fn, failed } = ACTIONS[action];
  const { error } = await supabase.rpc(fn, {
    _event_id: eventId,
    ...(target === "date" ? { _occurrence_date: date } : {}),
  });
  if (!error) return null;
  logError("Failed to cancel, restore or remove an event", error, { step: action, ids: { event: eventId } });
  return cancelRefusal(error.code) ?? failed(target);
}
