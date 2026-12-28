import { createClient, createServiceClient } from "@/lib/supabase/server";
import { sendFamilyInviteEmail } from "@/lib/email/resend";
import { resolveEmailBranding } from "@/lib/email/identity";
import { NextResponse } from "next/server";
import { siteConfig } from "@/lib/config";
import { isMemberRole } from "@/lib/roles";
import { CHILD_INVITE_REFUSED } from "@/lib/household";
import { isSpentInvite } from "@/lib/households/spentInvite";
import { logError } from "@/lib/log";
import { normalizeEmail } from "@/lib/sanitize";
import { displayName, hasName } from "@/lib/names";

function checkFailed(error: unknown) {
  logError("family-invites: open invite check failed", error, { route: "/api/family-invites" });
  return NextResponse.json({ error: "Failed to create invite" }, { status: 500 });
}

/**
 * POST /api/family-invites
 *
 * Sends an invite email to a person who exists as a family_members record
 * (lightweight non-auth record) so they can create their own account and
 * be linked to the household.
 *
 * API-only: no screen on the web or in the phone app calls this route.
 *
 * A child without an account can't be invited: the
 * family_invites_refuse_child() trigger refuses the insert, which answers 403.
 * An adult a church admin invited can be, even when they are listed as Child.
 *
 * An open invite blocks another. For an adult a church admin invited, it stops
 * blocking once the setup link it led to has expired.
 *
 * RLS on family_members is the authorization: the row is visible to a church
 * admin and the person's own household, and anyone else gets the 404 below.
 *
 * Input:  { family_member_id: string, invite_email: string }
 * Output: { success: true, message: string }
 */
export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Load the caller's profile to check their role
  const { data: callerProfile } = await supabase
    .from("profiles")
    .select("role, first_name, last_name, preferred_name, suffix")
    .eq("id", user.id)
    .single();

  if (!callerProfile) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  if (!isMemberRole(callerProfile.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const { family_member_id } = body as { family_member_id?: string };
  const invite_email = normalizeEmail(
    typeof body.invite_email === "string" ? body.invite_email : null,
  );

  if (!family_member_id || !invite_email) {
    return NextResponse.json(
      { error: "family_member_id and invite_email are required" },
      { status: 400 },
    );
  }

  // Load the family_members record, under the caller's RLS
  const { data: familyMember, error: fmError } = await supabase
    .from("family_members")
    .select("id, org_id, family_id, first_name, last_name, claimed_profile_id, listed_as_adult")
    .eq("id", family_member_id)
    .single();

  if (fmError || !familyMember) {
    return NextResponse.json(
      { error: "Family member not found" },
      { status: 404 },
    );
  }

  // Check if already claimed
  if (familyMember.claimed_profile_id) {
    return NextResponse.json(
      { error: "This family member already has an account" },
      { status: 409 },
    );
  }

  const { data: openInvites, error: openError } = await supabase
    .from("family_invites")
    .select("token")
    .eq("family_member_id", family_member_id)
    .is("accepted_at", null);
  if (openError) return checkFailed(openError);

  let blocked = openInvites.length > 0;
  if (blocked && familyMember.listed_as_adult) {
    // Only a church admin can read access requests, and the household needs to
    // know no more than whether each of its own invites still works.
    const service = await createServiceClient();
    const { data: requests, error: requestsError } = await service
      .from("access_requests")
      .select("invite_token, status, signup_token, token_expires_at")
      .eq("org_id", familyMember.org_id)
      .in("invite_token", openInvites.map((i) => i.token));
    if (requestsError) return checkFailed(requestsError);
    const now = new Date();
    blocked = openInvites.some(
      (i) => !isSpentInvite((requests ?? []).filter((r) => r.invite_token === i.token), now),
    );
  }

  if (blocked) {
    return NextResponse.json(
      {
        error:
          "A pending invite already exists for this family member. Check your email or wait for it to expire.",
      },
      { status: 409 },
    );
  }

  // Insert the invite record
  const { data: invite, error: insertError } = await supabase
    .from("family_invites")
    .insert({
      family_member_id,
      family_id: familyMember.family_id,
      invite_email,
      sent_at: new Date().toISOString(),
      created_by: user.id,
    })
    .select("token, org_id")
    .single();

  if (insertError?.code === "HP002") {
    return NextResponse.json({ error: CHILD_INVITE_REFUSED }, { status: 403 });
  }

  if (insertError || !invite) {
    logError("family-invites insert error", insertError, { route: "/api/family-invites" });
    return NextResponse.json(
      { error: "Failed to create invite" },
      { status: 500 },
    );
  }

  // org_id comes from the invite row just inserted under RLS (the caller's
  // org), so the branding below follows the recipient's org. The link needs
  // no org: /join/family/[token] resolves it from the invite token's row.
  const joinLink = `${siteConfig.url}/join/family/${invite.token}`;

  // Build the inviter's display name
  const inviterName = hasName(callerProfile) ? displayName(callerProfile) : "A member";

  // Build the family member's display name
  const memberName = [familyMember.first_name, familyMember.last_name]
    .filter(Boolean)
    .join(" ");

  try {
    await sendFamilyInviteEmail(
      invite_email,
      inviterName,
      memberName,
      joinLink,
      await resolveEmailBranding(invite.org_id),
    );
  } catch (emailError) {
    logError("Failed to send family invite email", emailError, { route: "/api/family-invites" });
    // Return success anyway — the invite row was created, they can resend
    return NextResponse.json({
      success: true,
      message:
        "Invite created but email delivery failed. Please try again or contact support.",
      warning: "email_failed",
    });
  }

  return NextResponse.json({
    success: true,
    message: `Invite sent to ${invite_email}`,
  });
}
