import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { requireOrgAdmin } from "@/lib/members/access";
import { messagesErrorStatus } from "@/lib/messages/reports";

/**
 * Closes a report and leaves the message as it is. report_dismiss() checks
 * the caller may review the report; this route is for church admins only.
 * Dismissing a closed report again succeeds.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.status === 401 ? "Unauthorized" : "Forbidden" }, { status: gate.status });
  }

  const { error } = await gate.supabase.rpc("report_dismiss", { _report_id: id });
  if (error) {
    const status = messagesErrorStatus(error.code);
    if (status === 500) logError("Dismissing a report failed", error, { route: "/api/admin/reports/[id]/dismiss", ids: { report: id } });
    return NextResponse.json({ error: "Couldn't dismiss the report." }, { status });
  }
  return NextResponse.json({ ok: true });
}
