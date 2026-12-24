import { tellCheck, type Tell, type TellCheck, type TellQuestion } from "@/lib/events/tell";
import { logError } from "@/lib/log";
import type { createClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";

type BrowserClient = ReturnType<typeof createClient>;

const CHECK_MS = 10_000;

/** Whether to offer the choice. A check that fails offers it: the database decides again when the action is done. */
export async function checkTell(supabase: BrowserClient, { action, eventId, date, change }: TellQuestion): Promise<TellCheck> {
  const { data, error } = await supabase
    .rpc("event_tell_check", {
      _action: action,
      _event_id: eventId,
      ...(date ? { _occurrence_date: date } : {}),
      ...(change ? { _change: change as Json } : {}),
    })
    .abortSignal(AbortSignal.timeout(CHECK_MS));
  if (error) logError("Failed to check whom an event action would tell", error, { step: action, ids: { event: eventId } });
  return error ? "ask" : tellCheck(data);
}

export type ActResult = { ok: true; missed: boolean } | { ok: false; code?: string };

/** Does the action and tells people, all or nothing. */
export async function actAndTell({ action, eventId, date, change }: TellQuestion, tell: Tell): Promise<ActResult> {
  try {
    const response = await fetch(`/api/events/${eventId}/act`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, date: date ?? null, change: change ?? null, note: tell.note, requestId: tell.requestId }),
    });
    const body: { ok?: boolean; missed?: boolean; code?: string } | null = await response.json().catch(() => null);
    return response.ok && body?.ok ? { ok: true, missed: !!body.missed } : { ok: false, code: body?.code };
  } catch (error) {
    logError("An event action with a notice got no answer", error, { step: action, ids: { event: eventId } });
    return { ok: false };
  }
}
