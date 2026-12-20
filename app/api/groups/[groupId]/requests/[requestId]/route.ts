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

const SIGNUP_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const json = (body: AccessReviewReply, status: number) => NextResponse.json<AccessReviewReply>(body, { status });
const failed = () => json({ error: reviewErrorMessage(undefined) }, 500);

/**
 * POST /api/groups/[groupId]/requests/[requestId] — a leader or member manager
 * approves or declines someone new to two42 who asked through an invite link.
 * review_group_access_request() decides who may, on the caller's own client,
 * from the request row's own org and group. When the approval lets them in,
 * this mails the setup link it minted; if the email never leaves, the request
 * goes back to waiting so it can be approved again. When the church asks a
 * church admin too, the person is told the church confirms next. Declining
 * sends nothing. The address and the token are never logged.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ groupId: string; requestId: string }> },
) {
  const { groupId, requestId } = await params;
  if (!isUuid(groupId) || !isUuid(requestId)) return json({ error: "Not found" }, 404);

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

  const signupToken = crypto.randomBytes(32).toString("hex");
  const tokenExpiresAt = new Date(Date.now() + SIGNUP_TOKEN_TTL_MS).toISOString();
  const { data, error } = await supabase.rpc("review_group_access_request", {
    _request_id: requestId,
    _approve: approve,
    _signup_token: signupToken,
    _token_expires_at: tokenExpiresAt,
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
    // Leaders cannot write access_requests, so the undo needs the service
    // client; the org is the one the request row resolved to above, and the
    // token match leaves a row someone has since re-approved alone.
    const service = await createServiceClient();
    const { data: undone, error: undoError } = await service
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
      .eq("signup_token", signupToken)
      .select("id");
    // A filtered update that matches nothing reports no error.
    if (undoError || !undone || undone.length === 0) {
      logError(
        "Group access request review: setup email never sent AND the approval could not be undone; access_requests row holds an unsent token",
        undoError,
        { route: "/api/groups/[groupId]/requests/[requestId]", ids },
      );
    }
    return json({ error: "We couldn't send the email right now. Try again in a few minutes." }, 500);
  }

  return json({ outcome: "signup_sent" }, 200);
}
