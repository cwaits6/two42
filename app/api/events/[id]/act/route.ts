import { after, NextResponse } from "next/server";
import { sendNotice } from "@/lib/events/sendNotice";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { createClient, createServiceClient } from "@/lib/supabase/server";

export const maxDuration = 60;
/** Leaves room for the receipts of the pushes before the request's own limit. */
const ANSWER_BY_MS = 35_000;
const STOP_BY_MS = 55_000;
const POLL_MS = 1_000;

const ACTIONS = ["change", "cancel", "restore", "delete"] as const;
type Action = (typeof ACTIONS)[number];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day the calendar has, which the digits alone don't show. */
function isDay(value: string): boolean {
  const at = Date.parse(`${value}T00:00:00Z`);
  return DAY.test(value) && !Number.isNaN(at) && new Date(at).toISOString().startsWith(value);
}

interface Act {
  action: Action;
  date: string | null;
  change: Record<string, unknown> | null;
  note: string | null;
  requestId: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function parse(body: unknown): Act | null {
  if (!isRecord(body)) return null;
  const { action, date = null, change = null, note = null, requestId } = body;
  if (!ACTIONS.includes(action as Action)) return null;
  if (date !== null && !(typeof date === "string" && isDay(date))) return null;
  if ((action === "change") !== isRecord(change)) return null;
  if (note !== null && typeof note !== "string") return null;
  const words = note?.trim() || null;
  if (words && [...words].length > 500) return null;
  if (typeof requestId !== "string" || !isUuid(requestId)) return null;
  return { action: action as Action, date, change: change as Act["change"], note: words, requestId };
}

const refused = (status: number, error: string, code?: string) =>
  NextResponse.json({ error, ...(code ? { code } : {}) }, { status });

/**
 * A host changes, cancels, restores or deletes an event, or one date of it, and tells the people who are
 * going, maybe or waiting. The database does the action and picks the people as the signed-in host; this
 * then sends. It answers only whether someone was missed: a name, a number or a reason could show who is
 * in a hidden person's household.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const started = Date.now();
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refused(401, "Unauthorized");
  const act = parse(await request.json().catch(() => null));
  if (!isUuid(id) || !act) return refused(400, "The request isn't valid.");

  // Before anything is saved: without the church there is nobody to send as.
  const { data: orgId, error: orgError } = await supabase.rpc("app_request_org_id");
  if (orgError || !orgId) {
    logError("Couldn't resolve the church for an event notice", orgError ?? undefined, { route: "/api/events/[id]/act", step: "app_request_org_id" });
    return refused(500, "Something went wrong. Try again.");
  }

  const { data, error } = await supabase.rpc("event_act", {
    _action: act.action,
    _event_id: id,
    ...(act.date ? { _occurrence_date: act.date } : {}),
    ...(act.change ? { _change: act.change } : {}),
    ...(act.note ? { _note: act.note } : {}),
    _request_id: act.requestId,
  });
  const done = (data as { notice_id: string; is_new: boolean; asks: string | null }[] | null)?.[0];
  if (error || !done) {
    logError("Event action with a notice failed", error ?? { code: "no_rows" }, { route: "/api/events/[id]/act", step: "event_act", ids: { event: id } });
    if (error?.code === "42501") return refused(403, "Forbidden", error.code);
    if (error?.code === "22023") return refused(400, "The request isn't valid.", error.code);
    // The rest of what a save can be refused for, which the form has words for.
    if (error?.code && /^(EC|SP|RC|HC)\d{3}$/.test(error.code)) return refused(409, "The event can't be saved.", error.code);
    return refused(500, "Something went wrong. Try again.", error?.code);
  }

  if (!done.is_new) return NextResponse.json({ ok: true, missed: await firstResult(supabase, act.requestId, started) });
  if (done.asks !== "ask") return NextResponse.json({ ok: true, missed: false });

  try {
    const { missed, followUp } = await sendNotice(
      await createServiceClient(),
      { orgId, noticeId: done.notice_id, eventId: id },
      { answerByMs: ANSWER_BY_MS, stopByMs: STOP_BY_MS },
    );
    after(async () => {
      try {
        await followUp();
      } catch (err) {
        logError("Following up a notice about an event failed", err, { route: "/api/events/[id]/act", step: "follow_up", ids: { notice: done.notice_id } });
      }
    });
    return NextResponse.json({ ok: true, missed });
  } catch (err) {
    // The action is saved, whatever became of the notice.
    logError("Sending a notice about an event failed", err, { route: "/api/events/[id]/act", step: "send", ids: { notice: done.notice_id } });
    return NextResponse.json({ ok: true, missed: true });
  }
}

/** For a repeat of a request: waits for what the first one sent. One that never finished missed someone. */
async function firstResult(supabase: Awaited<ReturnType<typeof createClient>>, requestId: string, started: number): Promise<boolean> {
  while (Date.now() - started < ANSWER_BY_MS + 5_000) {
    const { data, error } = await supabase.rpc("event_notice_result", { _request_id: requestId });
    if (error) {
      logError("Couldn't read what became of an event notice", error, { route: "/api/events/[id]/act", step: "event_notice_result" });
      return true;
    }
    const result = (data as { is_sent: boolean; missed: boolean }[] | null)?.[0];
    if (result?.is_sent) return result.missed;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return true;
}
