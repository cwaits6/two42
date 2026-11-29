import { NextResponse } from "next/server";
import { isUuid } from "@/lib/groups/active";
import { logError, stepOf } from "@/lib/log";
import { decryptBody, encryptBody, storedForm } from "@/lib/prayer/crypto";
import { parseRequestEdit, type PrayerRequestSaved } from "@/lib/prayer/requests";
import { createServiceClient } from "@/lib/supabase/server";
import { jsonBody, prayerWriter, readPrayerRequest, wroteRequest } from "../context";

type Params = { params: Promise<{ groupId: string; requestId: string }> };

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const failed = (step: string, error: unknown) => {
  logError("Failed to write a prayer request", error, {
    route: "/g/[groupId]/prayer/requests/[requestId]",
    step: stepOf(step),
  });
  return NextResponse.json({ error: "Save failed" }, { status: 500 });
};

/**
 * Marks a request answered, edits its text, or switches it between by-name and
 * anonymous. Its author may do all three; whoever the database says moderates
 * it may mark it answered or edit its text, never who it names.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { groupId, requestId } = await params;
  const writer = await prayerWriter(groupId);
  if (writer instanceof Response) return writer;
  if (!isUuid(requestId)) return notFound();

  const input = parseRequestEdit(await jsonBody(request));
  if (!input) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const { data: row, error } = await readPrayerRequest(writer, groupId, requestId);
  if (error) return failed("edit read", error);
  if (!row) return notFound();

  const isAuthorOfRow = wroteRequest(writer, row);
  if (!isAuthorOfRow && !row.can_moderate) return notFound();
  const anonymous = input.is_anonymous ?? row.is_anonymous;
  // A moderator who could flip it would unmask the author.
  if (anonymous !== row.is_anonymous && !isAuthorOfRow) {
    return NextResponse.json({ error: "Only the author can change this" }, { status: 403 });
  }
  if (anonymous && row.audience === "prayer_team") {
    return NextResponse.json({ error: "Prayer team requests always show your name" }, { status: 400 });
  }

  // Opened even when the text is replaced: under a wrong body key the new text
  // would be sealed with it, and stay unreadable once the right key is back.
  let current: string;
  try {
    const stored = row.body_ciphertext
      ? decryptBody(writer.keys, writer.orgId, row.id, row.body_ciphertext)
      : (row.body ?? "");
    current = input.body ?? stored;
  } catch (err) {
    return failed("open text", err);
  }

  const sealed = isAuthorOfRow
    ? storedForm(writer.keys, {
        id: row.id,
        orgId: writer.orgId,
        text: current,
        author: { anonymous, authorId: writer.userId },
      })
    : { body: null, body_ciphertext: encryptBody(writer.keys, writer.orgId, row.id, current) };
  // Guarded on the version read, so a concurrent switch to anonymous is not
  // undone by a write that read the row while it still named its author.
  const service = await createServiceClient();
  const { data: updated, error: updateError } = await service
    .from("prayer_requests")
    .update({
      ...sealed,
      is_answered: input.is_answered ?? row.is_answered,
      updated_at: new Date().toISOString(),
    })
    .eq("org_id", writer.orgId)
    .eq("group_id", groupId)
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id");
  if (updateError) return failed("update", updateError);
  if (!updated?.length) return NextResponse.json({ error: "Changed meanwhile" }, { status: 409 });
  return NextResponse.json<PrayerRequestSaved>({ ok: true });
}

/** Deletes a request, for its author or whoever the database says moderates it. */
export async function DELETE(_request: Request, { params }: Params) {
  const { groupId, requestId } = await params;
  const writer = await prayerWriter(groupId);
  if (writer instanceof Response) return writer;
  if (!isUuid(requestId)) return notFound();

  const { data: row, error } = await readPrayerRequest(writer, groupId, requestId);
  if (error) return failed("delete read", error);
  if (!row || (!row.can_moderate && !wroteRequest(writer, row))) return notFound();

  const service = await createServiceClient();
  const { data: deleted, error: deleteError } = await service
    .from("prayer_requests")
    .delete()
    .eq("org_id", writer.orgId)
    .eq("group_id", groupId)
    .eq("id", row.id)
    .select("id");
  if (deleteError) return failed("delete", deleteError);
  if (!deleted?.length) return notFound();
  return NextResponse.json<PrayerRequestSaved>({ ok: true });
}
