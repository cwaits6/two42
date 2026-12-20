import crypto from "crypto";
import { NextResponse } from "next/server";
import { resolveEmailBranding } from "@/lib/email/identity";
import { sendGroupRequestApprovedEmail } from "@/lib/email/resend";
import { sendSetupLinkEmail } from "@/lib/email/setupLink";
import { isUuid } from "@/lib/groups/active";
import type { AccessReviewReply } from "@/lib/groups/invites";
import { reviewErrorMessage } from "@/lib/groups/joining";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const json = (body: AccessReviewReply, status: number) => NextResponse.json<AccessReviewReply>(body, { status });
const failed = () => json({ error: reviewErrorMessage(undefined) }, 500);

/**
 * POST /api/groups/[groupId]/requests/[requestId] — a leader or member manager
 * approves or declines someone new to two42 who asked through an invite link.
 * review_group_access_request() decides who may, on the caller's own client,
 * from the request row's own org and group. When the approval lets them in,
 * this stores a setup token it minted (the function never takes one, so no
 * leader can choose it) and mails the link; if either step fails, the request
 * goes back to waiting so it can be approved again. When the church asks a
 * church admin too, the person is told the church confirms next. Declining
 * sends nothing. The address and the token are never logged.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ groupId: string; requestId: string }> },
) {
  const { groupId: rawGroupId, requestId } = await params;
  if (!isUuid(rawGroupId) || !isUuid(requestId)) return json({ error: "Not found" }, 404);
  // Postgres returns uuids in lowercase, and the row's group is compared below.
  const groupId = rawGroupId.toLowerCase();

  const body = (await request.json().catch(() => null)) as { approve?: unknown } | null;
  if (typeof body?.approve !== "boolean") return json({ error: "Invalid request" }, 400);
  const approve = body.approve;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);
  const orgId = await resolveRequestOrgId(supabase, { label: "Group access request review" });
  if (!orgId) return json({ error: "Unauthorized" }, 401);
  const ids = { user: user.id, group: groupId, request: requestId, org: orgId };

  const { data, error } = await supabase.rpc("review_group_access_request", {
    _group_id: groupId,
    _request_id: requestId,
    _approve: approve,
  });
  if (error) {
    if (error.code === "GJ004") return json({ error: reviewErrorMessage(error.code), code: error.code }, 404);
    if (error.code === "GI003") {
      return json({ error: "This person can't set up an account with that email address anymore.", code: error.code }, 409);
    }
    logError("Group access request review failed", error, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    return failed();
  }
  const row = data?.[0];
  // The function reads the row by id within the caller's org; a row naming
  // another org or group is not the one this page asked about.
  if (!row || row.org_id !== orgId || row.group_id !== groupId) {
    logError("Group access request review returned no matching row", undefined, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    return failed();
  }

  if (row.outcome === "declined") return json({ outcome: "declined" }, 200);

  if (row.outcome === "church_admin") {
    // The approval stands whether or not this note arrives; the setup link
    // follows the church admin's approval.
    try {
      await sendGroupRequestApprovedEmail(row.email, row.name, row.group_name, await resolveEmailBranding(orgId));
    } catch (sendError) {
      logError("Group access request review: the church-confirms-next email failed", sendError, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    }
    return json({ outcome: "church_admin" }, 200);
  }

  if (row.outcome !== "signup_sent") {
    logError("Group access request review returned an unknown outcome", undefined, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    return failed();
  }

  // Leaders cannot write access_requests, so the token and the undo need the
  // service client; the org is the one the request row resolved to above.
  const service = await createServiceClient();
  const signupToken = crypto.randomBytes(32).toString("hex");
  const { data: stored, error: storeError } = await service
    .from("access_requests")
    .update({ signup_token: signupToken })
    .eq("id", requestId)
    .eq("org_id", orgId)
    .eq("status", "approved")
    .eq("reviewed_by", user.id)
    .is("signup_token", null)
    .select("id");

  // Only the approval this call made is put back: one still with no token, or
  // one holding the token minted here. A row someone has since re-approved
  // holds another token and is left alone.
  async function undo(token: string, orUntokened: boolean) {
    let reset = service
      .from("access_requests")
      .update({
        status: "awaiting_leader",
        signup_token: null,
        token_expires_at: null,
        reviewed_by: null,
        reviewed_at: null,
        group_approved_by: null,
        group_approved_at: null,
      })
      .eq("id", requestId)
      .eq("org_id", orgId)
      .eq("status", "approved");
    // An error from the store can hide a write that committed, so that path
    // matches either state; the token is hex, safe inside the filter.
    reset = orUntokened ? reset.or(`signup_token.is.null,signup_token.eq.${token}`) : reset.eq("signup_token", token);
    const { data: undone, error: undoError } = await reset.select("id");
    // A filtered update that matches nothing reports no error.
    if (undoError || !undone || undone.length === 0) {
      logError(
        "Group access request review: setup email never sent AND the approval could not be undone; access_requests row is approved without a delivered token",
        undoError,
        { route: "/api/groups/[groupId]/requests/[requestId]", ids },
      );
    }
  }

  if (storeError || !stored || stored.length === 0) {
    logError("Group access request review: the setup token could not be stored", storeError, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    await undo(signupToken, true);
    return failed();
  }

  try {
    await sendSetupLinkEmail({
      orgId,
      email: row.email,
      name: row.name,
      groupName: row.group_name,
      signupToken,
    });
  } catch (sendError) {
    logError("Group access request review: setup email failed", sendError, { route: "/api/groups/[groupId]/requests/[requestId]", ids });
    await undo(signupToken, false);
    return json({ error: "We couldn't send the email right now. Try again in a few minutes." }, 500);
  }

  return json({ outcome: "signup_sent" }, 200);
}
