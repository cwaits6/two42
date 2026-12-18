import { NextResponse, after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logError } from "@/lib/log";
import { messagesErrorStatus, parseReportRequest } from "@/lib/messages/reports";
import { notifyChurchAdminsOfReport } from "@/lib/messages/reportEmail";

/**
 * Reports a message. The phone sends what it opened: the message's text, how
 * many photos it has, and up to five earlier messages of the conversation.
 * The server holds only ciphertext, so those copies are what a church admin
 * reads. The phone then uploads each photo to the report-photos bucket under
 * `<org>/reports/<id>/<n>.jpg`, n from 0, with the id returned here. A second
 * report of the same message by the same person returns the first, changes
 * nothing and emails no one again.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const report = parseReportRequest(await request.json().catch(() => null));
  if (!report) return NextResponse.json({ error: "Invalid report" }, { status: 400 });

  const failed = () => NextResponse.json({ error: "Couldn't send the report." }, { status: 500 });

  // Row security shows a person their own reports, so this says whether the
  // report below is a new one.
  const { data: earlier, error: earlierError } = await supabase
    .from("reported_messages")
    .select("id")
    .eq("message_id", report.messageId)
    .eq("reporter_id", user.id)
    .maybeSingle();
  if (earlierError) {
    logError("Message report: checking for an earlier report failed", earlierError, { route: "/api/messages/reports" });
    return failed();
  }

  const { data: reportId, error } = await supabase.rpc("message_report", {
    _message_id: report.messageId,
    ...(report.text ? { _text: report.text } : {}),
    ...(report.note ? { _note: report.note } : {}),
    _earlier: report.earlier.map((earlier) => ({
      message_id: earlier.messageId,
      ...(earlier.text ? { text: earlier.text } : {}),
      has_photo: earlier.hasPhoto,
    })),
    _photo_count: report.photoCount,
  });
  if (error || !reportId) {
    const status = messagesErrorStatus(error?.code);
    if (status === 500) logError("Message report failed", error, { route: "/api/messages/reports" });
    return status === 500 ? failed() : NextResponse.json({ error: "Couldn't report that message." }, { status });
  }

  if (!earlier) {
    // The org comes from the row the caller's own client reads back.
    const { data: row, error: rowError } = await supabase
      .from("reported_messages")
      .select("org_id")
      .eq("id", reportId)
      .single();
    if (rowError || !row) {
      logError("Message report: reading the report back failed; no email sent", rowError, { route: "/api/messages/reports", ids: { report: reportId } });
    } else {
      after(() => notifyChurchAdminsOfReport(row.org_id, reportId));
    }
  }

  return NextResponse.json({ id: reportId });
}
