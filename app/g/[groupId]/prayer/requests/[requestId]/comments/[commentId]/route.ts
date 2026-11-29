import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError, stepOf } from "@/lib/log";
import { authorHashes } from "@/lib/prayer/commentThread";
import type { PrayerRequestSaved } from "@/lib/prayer/requests";
import { createServiceClient } from "@/lib/supabase/server";
import { prayerWriter, readPrayerRequest, wroteRequest } from "../../../context";

type Params = { params: Promise<{ groupId: string; requestId: string; commentId: string }> };

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const failed = (step: string, error: unknown) => {
  logError("Failed to delete a prayer comment", error, {
    route: "/g/[groupId]/prayer/requests/[requestId]/comments/[commentId]",
    step: stepOf(step),
  });
  return NextResponse.json({ error: "Save failed" }, { status: 500 });
};

/**
 * Deletes a comment, for its writer, the person who posted the request, or
 * whoever the database says moderates the request. Anyone else, and anyone
 * who can't read the request, gets the same 404 as a missing comment.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const { groupId, requestId, commentId } = await params;
  const writer = await prayerWriter(groupId);
  if (writer instanceof Response) return writer;
  if (!isUuid(requestId) || !isUuid(commentId)) return notFound();

  const { data: parent, error: requestError } = await readPrayerRequest(writer, groupId, requestId);
  if (requestError) return failed("request read", requestError);
  if (!parent) return notFound();

  const service = await createServiceClient();
  let remove = service
    .from("prayer_comments")
    .delete()
    .eq("org_id", writer.orgId)
    .eq("request_id", parent.id)
    .eq("id", commentId);
  // Otherwise only the writer's own comment, named or under a hidden name.
  if (!parent.can_moderate && !wroteRequest(writer, parent)) {
    const hashes = authorHashes(writer.keys, writer.orgId, commentId, writer.userId);
    remove = remove.or(`writer_id.eq.${writer.userId},writer_hash.in.(${hashes.map((h) => `"${h}"`).join(",")})`);
  }
  const { data: deleted, error } = await remove.select("id");
  if (error) return failed("delete", error);
  if (!deleted?.length) return notFound();
  return NextResponse.json<PrayerRequestSaved>({ ok: true });
}
