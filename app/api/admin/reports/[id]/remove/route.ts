import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { requireOrgAdmin } from "@/lib/members/access";
import { messagesErrorStatus } from "@/lib/messages/reports";

/**
 * Removes the message a report is about. report_remove_message() checks the
 * caller is a church admin of the report's church and records the removal,
 * which is what each phone in the conversation acts on; it also closes every
 * open report on that message. Removing a removed message again succeeds.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.status === 401 ? "Unauthorized" : "Forbidden" }, { status: gate.status });
  }

  const { error } = await gate.supabase.rpc("report_remove_message", { _report_id: id });
  if (error) {
    const status = messagesErrorStatus(error.code);
    if (status === 500) logError("Removing a reported message failed", error, { route: "/api/admin/reports/[id]/remove", ids: { report: id } });
    return NextResponse.json({ error: "Couldn't delete the message." }, { status });
  }
  return NextResponse.json({ ok: true });
}
