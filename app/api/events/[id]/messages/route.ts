import { NextResponse } from "next/server";
import { cleanMessage, isMessageChoice, MESSAGE_MAX, senderName } from "@/lib/events/hostMessages";
import { hostMessageResult, sendHostMessage } from "@/lib/events/sendMessage";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";

export const maxDuration = 60;
/** Leaves time to store the numbers and answer before the platform stops the request. */
const BUDGET_MS = 50_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What a client sends; every field is checked before use. */
interface SendBody {
  date?: unknown;
  choice?: unknown;
  message?: unknown;
  requestId?: unknown;
}

/** The nullable columns, which the generated types do not mark. */
type Started = Omit<
  Database["public"]["Functions"]["event_message_start"]["Returns"][number],
  "message_id" | "occurrence" | "unreachable"
> & { message_id: string | null; occurrence: string | null; unreachable: number | null };

/**
 * A host sends a message about one date of an event. Answers only numbers:
 * never who gets it. A repeat of the same requestId answers the first send's.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const deadline = Date.now() + BUDGET_MS;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body: SendBody | null = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? cleanMessage(body.message) : "";
  if (
    !isUuid(id) ||
    typeof body?.date !== "string" ||
    !DAY.test(body.date) ||
    !isMessageChoice(body.choice) ||
    typeof body.requestId !== "string" ||
    !isUuid(body.requestId) ||
    message === "" ||
    message.length > MESSAGE_MAX
  ) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Checks that the caller hosts this event, and chooses the people, in one step.
  const { data, error } = await supabase.rpc("event_message_start", {
    _event_id: id,
    _date: body.date,
    _choice: body.choice,
    _body: message,
    _request_id: body.requestId,
  });
  if (error?.code === "42501") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (error?.code === "22023") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const started = (data as Started[] | null)?.[0];
  if (error || !started) {
    logError("Failed to start a host's message", error ?? { code: "no_rows" }, { route: "/api/events/[id]/messages", ids: { event: id } });
    return NextResponse.json({ error: "Couldn't send the message" }, { status: 500 });
  }
  if (!started.message_id) {
    return NextResponse.json({ nobody: true, unreachable: started.unreachable ?? 0 });
  }

  try {
    const result = started.is_new
      ? await sendHostMessage(
          {
            orgId: started.org_id,
            messageId: started.message_id,
            groupId: started.group_id,
            eventId: started.open_event_id,
            occurrence: started.occurrence && new Date(started.occurrence).toISOString(),
            title: started.title,
            startsAt: started.starts_at,
            endsAt: started.ends_at,
            replyTo: started.reply_to.trim(),
            host: senderName(started),
            message,
          },
          { deadline },
        )
      : await hostMessageResult(started.org_id, started.message_id, { deadline });
    if (result) return NextResponse.json(result);
  } catch (err) {
    logError("A host's message has no result", err, { route: "/api/events/[id]/messages", ids: { event: id, message: started.message_id } });
  }
  return NextResponse.json({ error: "Couldn't send the message" }, { status: 502 });
}
