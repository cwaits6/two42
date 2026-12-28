import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { isPdf } from "@/lib/serving/pdfContent";
import { PDF_MAX_BYTES, TEAM_FILES_BUCKET, titleProblem } from "@/lib/serving/teamPage";
import { removeTeamFile } from "@/lib/storage/delete";
import { orgObjectPath, relObjectPath } from "@/lib/storage/paths";
import { createClient, createServiceClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const ROUTE = "/api/teams/[teamId]/files";
const NO_SUCH_FILE = "TP001";
const FULL = "TP002";

const refused = (status: number, error: string) => NextResponse.json({ error }, { status });

/**
 * Lists a PDF an editor has just uploaded to the team-files bucket, once its
 * content is found to be a PDF. Storage knows only the type the upload claimed,
 * and the file is too large to send through here. Until this lists it the file
 * opens for nobody. The phone app calls it with its bearer token.
 */
export async function POST(request: Request, { params }: { params: Promise<{ teamId: string }> }) {
  const teamId = (await params).teamId.toLowerCase();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refused(401, "Unauthorized");

  const body = (await request.json().catch(() => null)) as { id?: unknown; title?: unknown } | null;
  const { id, title } = body ?? {};
  if (!isUuid(teamId) || typeof id !== "string" || !isUuid(id) || typeof title !== "string" || titleProblem(title)) {
    return refused(400, "Bad request");
  }
  const itemId = id.toLowerCase();
  const context = { route: ROUTE, ids: { team: teamId, item: itemId } };

  const orgId = await resolveRequestOrgId(supabase, { label: "Team file" });
  if (!orgId) return refused(503, "Unavailable");
  const { data: canEdit, error: editError } = await supabase.rpc("can_edit_team_page", { _team_id: teamId });
  if (editError) {
    logError("team page right check failed", editError, context);
    return refused(500, "Unavailable");
  }
  if (canEdit !== true) return refused(403, "Forbidden");

  const key = `${orgObjectPath(orgId, relObjectPath("teams", teamId, itemId))}.pdf`;
  const service = await createServiceClient();
  // org-anchor: storage.objects has no org_id; the key is built from the org and team checked above
  const { data: file, error: fileError } = await service.storage.from(TEAM_FILES_BUCKET).download(key);
  if (fileError || !file) {
    logError("team file read failed", fileError ?? undefined, context);
    return refused(500, "Unavailable");
  }
  if (file.size > PDF_MAX_BYTES || !isPdf(new Uint8Array(await file.arrayBuffer()))) {
    await removeTeamFile(orgId, key);
    return refused(422, "Not a PDF");
  }

  const { error } = await service.rpc("team_pdf_add", { _org_id: orgId, _team_id: teamId, _item_id: itemId, _title: title });
  if (error?.code === FULL) {
    await removeTeamFile(orgId, key);
    return refused(409, "Full");
  }
  if (error) {
    logError("team file not listed", error, context);
    return refused(error.code === NO_SUCH_FILE ? 404 : 500, "Unavailable");
  }
  return NextResponse.json({ ok: true });
}
