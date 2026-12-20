import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { requireOrgAdmin } from "@/lib/members/access";
import { contentReportErrorStatus } from "@/lib/reports/request";

/** Closes a content report and leaves what was reported as it is. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.status === 401 ? "Unauthorized" : "Forbidden" }, { status: gate.status });
  }

  const { error } = await gate.supabase.rpc("content_report_dismiss", { _report_id: id });
  if (error) {
    const status = contentReportErrorStatus(error.code);
    if (status === 500) {
      logError("Dismissing a content report failed", error, { route: "/api/admin/reports/content/[id]/dismiss", ids: { report: id } });
    }
    return NextResponse.json({ error: "Couldn't dismiss the report." }, { status });
  }
  return NextResponse.json({ ok: true });
}
