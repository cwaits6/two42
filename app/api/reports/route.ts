import { NextResponse } from "next/server";
import { logError, stepOf } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { wroteComment, type SealedCommentRow } from "@/lib/prayer/commentThread";
import { isAuthor, type PrayerKeys } from "@/lib/prayer/crypto";
import { loadPrayerKeys } from "@/lib/prayer/keys";
import { contentReportErrorStatus, parseContentReport } from "@/lib/reports/request";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient, createServiceClient } from "@/lib/supabase/server";


type CommentOwner = Pick<SealedCommentRow, "id" | "request_id" | "writer_id" | "writer_hash">;
type Read<T> = { data: T | null; error: unknown };
type Checked = "ok" | "own" | "missing" | { error: unknown };

function failed(step: string, error: unknown) {
  logError("Reporting content failed", error, { route: "/api/reports", step: stepOf(step) });
  return NextResponse.json({ error: "Couldn't send the report." }, { status: 500 });
}

function answer(checked: "own" | "missing") {
  return checked === "own"
    ? NextResponse.json({ error: "own" }, { status: 403 })
    : NextResponse.json({ error: "Not found" }, { status: 404 });
}

function rpcFailure(error: { code?: string }, step: string) {
  const status = contentReportErrorStatus(error.code);
  if (status === 500) return failed(step, error);
  if (status === 403) return answer("own");
  if (status === 404) return answer("missing");
  return NextResponse.json({ error: "Invalid request" }, { status });
}

/** Whether the viewer asked a request, by name or, on an anonymous one, by its author hash. */
function askedRequest(
  keys: PrayerKeys,
  orgId: string,
  viewerId: string,
  row: { id: string | null; mine: boolean | null; is_anonymous: boolean | null; author_hash: string | null },
): boolean {
  if (row.mine === true) return true;
  return row.is_anonymous === true && !!row.id && !!row.author_hash && isAuthor(keys, orgId, row.id, viewerId, row.author_hash);
}

/**
 * Reports a prayer request, a prayer comment, an announcement comment or a
 * profile. The phone app calls it with its bearer token.
 */
export async function POST(request: Request) {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const input = parseContentReport(await request.json().catch(() => null));
  if (!input) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  if (input.kind === "profile" && input.id === user.id) return answer("own");

  const supabase = await createClient();
  const orgId = await resolveRequestOrgId(supabase, { label: "Report content" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const note = input.note ? { _note: input.note } : {};

  if (input.kind === "announcement_comment" || input.kind === "profile") {
    const { data, error } = await supabase.rpc("content_report", { _kind: input.kind, _target_id: input.id, ...note });
    if (error) return rpcFailure(error, input.kind);
    return NextResponse.json({ id: data });
  }

  const keys = loadPrayerKeys();
  if (!keys) {
    logError("Prayer keys are not configured", undefined, { route: "/api/reports" });
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
  const service = await createServiceClient();

  // The database shows the viewer every row it can judge, so a row it
  // returns is one they can read.
  const checkRequest = async (id: string): Promise<Checked> => {
    const { data, error } = await supabase
      .from("prayer_wall")
      .select("id, mine, is_anonymous, author_hash")
      .eq("org_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (error) return { error };
    if (!data?.id) return "missing";
    return askedRequest(keys, orgId, user.id, data) ? "own" : "ok";
  };

  // A private comment whose reader the database can't judge (a hidden-name
  // one, or any on an anonymous request) is read on the service key, and the
  // viewer may report it only when they asked the request, as the board shows it.
  const checkComment = async (id: string): Promise<Checked> => {
    const readable: Read<CommentOwner> = await supabase
      .from("prayer_comments")
      .select("id, request_id, writer_id, writer_hash")
      .eq("org_id", orgId)
      .eq("id", id)
      .maybeSingle();
    if (readable.error) return { error: readable.error };
    if (readable.data) return wroteComment(keys, orgId, user.id, readable.data) ? "own" : "ok";

    const hidden: Read<CommentOwner> = await service
      .from("prayer_comments")
      .select("id, request_id, writer_id, writer_hash")
      .eq("org_id", orgId)
      .eq("id", id)
      .eq("only_asker", true)
      .maybeSingle();
    if (hidden.error) return { error: hidden.error };
    if (!hidden.data) return "missing";
    if (wroteComment(keys, orgId, user.id, hidden.data)) return "own";
    const parent = await checkRequest(hidden.data.request_id);
    if (typeof parent === "object") return parent;
    return parent === "own" ? "ok" : "missing";
  };

  const checked = input.kind === "prayer_request" ? await checkRequest(input.id) : await checkComment(input.id);
  if (typeof checked === "object") return failed(`${input.kind} read`, checked.error);
  if (checked !== "ok") return answer(checked);

  // org-anchor: prayer_content_report() takes the org from the reported row, which the
  // request client has just read in orgId, and refuses a reporter of another org
  const { data, error } = await service.rpc("prayer_content_report", {
    _reporter: user.id,
    _kind: input.kind,
    _target_id: input.id,
    ...note,
  });
  if (error) return rpcFailure(error, input.kind);
  return NextResponse.json({ id: data });
}
