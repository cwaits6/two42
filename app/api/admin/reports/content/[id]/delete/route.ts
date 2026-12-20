import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { requireOrgAdmin } from "@/lib/members/access";
import { resolveRequestOrgId } from "@/lib/org";
import { contentReportErrorStatus } from "@/lib/reports/request";
import { removeAvatarObjects } from "@/lib/storage/delete";
import { parseStoragePublicUrl } from "@/lib/storage/paths";

/**
 * Deletes what a content report is about, or a profile's photo, and closes
 * every open report on it. `deleted` is false when it was already gone; the
 * reports close either way.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const gate = await requireOrgAdmin();
  if (!gate.ok) {
    return NextResponse.json({ error: gate.status === 401 ? "Unauthorized" : "Forbidden" }, { status: gate.status });
  }
  // Resolved before anything is deleted, so the photo's file is never left without an org to check its key against.
  const orgId = await resolveRequestOrgId(gate.supabase, { label: "Delete reported content" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await gate.supabase.rpc("content_report_delete", { _report_id: id });
  if (error) {
    const status = contentReportErrorStatus(error.code);
    if (status === 500) logError("Deleting reported content failed", error, { route: "/api/admin/reports/content/[id]/delete", ids: { report: id } });
    return NextResponse.json({ error: "Couldn't delete it." }, { status });
  }

  const result = (data ?? {}) as { deleted?: boolean; photo_url?: string | null };
  if (result.photo_url) {
    const parsed = parseStoragePublicUrl(result.photo_url);
    // content_report_delete() hands back only a profile's own photo; a key outside the church's profiles is never removed.
    if (parsed?.bucket === "avatars" && parsed.path.startsWith(`${orgId}/profiles/`)) {
      // The photo is already off the profile; a file left behind is logged by removeAvatarObjects().
      await removeAvatarObjects(orgId, [parsed.path]);
    } else {
      logError("Reported photo has no avatars key", undefined, { route: "/api/admin/reports/content/[id]/delete", ids: { report: id } });
    }
  }
  return NextResponse.json({ ok: true, deleted: result.deleted === true });
}
