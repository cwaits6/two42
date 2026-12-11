import { createClient } from "@/lib/supabase/server";
import { sendInviteEmail } from "@/lib/email/resend";
import { resolveEmailBranding } from "@/lib/email/identity";
import { NextResponse } from "next/server";
import crypto from "crypto";
import { siteConfig } from "@/lib/config";
import { logError } from "@/lib/log";
import { REQUEST_CHANGED } from "@/lib/admin/requestChanged";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const supabase = await createClient();

  // Verify the caller is an admin
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { email, name, id, groupId } = await request.json();

  if (!email || !name) {
    return NextResponse.json({ error: "Missing email or name" }, { status: 400 });
  }
  // id and groupId name the request as the admin saw it. A newer invite link
  // can move a pending request to another group, and approving the moved row
  // would admit the person somewhere the admin never looked at. iPhone builds
  // from before this send neither, and approve by email as they always did.
  if (
    (id !== undefined && (typeof id !== "string" || !UUID.test(id))) ||
    (groupId !== undefined && groupId !== null && (typeof groupId !== "string" || !UUID.test(groupId)))
  ) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    // Generate a secure signup token (expires in 7 days)
    const signupToken = crypto.randomBytes(32).toString("hex");
    const tokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // Update the access request with approval status and signup token
    let approval = supabase
      .from("access_requests")
      .update({
        status: "approved",
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        signup_token: signupToken,
        token_expires_at: tokenExpiresAt,
      })
      .eq("email", email)
      .eq("status", "pending");
    if (id !== undefined) approval = approval.eq("id", id);
    if (groupId !== undefined) {
      approval = groupId === null ? approval.is("group_id", null) : approval.eq("group_id", groupId);
    }
    const { data: updated, error: updateError } = await approval.select();

    if (updateError) {
      throw updateError;
    }

    if ((!updated || updated.length === 0) && id !== undefined) {
      const { data: still, error: stillError } = await supabase
        .from("access_requests")
        .select("id")
        .eq("id", id)
        .eq("status", "pending");
      if (stillError) throw stillError;
      if (still && still.length > 0) {
        return NextResponse.json({ error: REQUEST_CHANGED }, { status: 409 });
      }
    }

    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: "No pending request found for this email" },
        { status: 404 }
      );
    }

    // The org comes from the row just updated under RLS — the caller's own
    // org — so the branding follows the recipient's org. The link needs no
    // org: /setup-account resolves it from the signup token's row.
    const orgId = updated[0].org_id;
    const signupLink = `${siteConfig.url}/setup-account?token=${signupToken}`;
    try {
      await sendInviteEmail(email, name, signupLink, await resolveEmailBranding(orgId));
    } catch (sendError) {
      // Roll the request back to pending so a retry doesn't 404 — mirrors
      // /api/platform/organizations/[id]/invite-owner's rollback-on-send-failure.
      const { error: rollbackError } = await supabase
        .from("access_requests")
        .update({ status: "pending", signup_token: null, token_expires_at: null })
        .eq("email", email)
        .eq("signup_token", signupToken);
      if (rollbackError) {
        // The row is now stuck approved with a token nobody received. Name it
        // by id (never the email — PII stays out of logs) so an operator can
        // find and repair it.
        logError(
          "Invite email send failed AND rollback failed; access_requests row is approved with an unsent token",
          rollbackError,
          { route: "/api/admin/approve", ids: { access_request: updated[0].id, org: orgId } },
        );
      } else {
        logError(
          "Invite email send failed; approval rolled back",
          sendError,
          { route: "/api/admin/approve" },
        );
      }
      return NextResponse.json(
        { error: "Failed to send invite email" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    logError("Approval error", error, { route: "/api/admin/approve" });
    return NextResponse.json(
      { error: "Failed to process approval" },
      { status: 500 }
    );
  }
}
