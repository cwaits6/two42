import { createServiceClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { logError } from "@/lib/log";
import {
  EXPIRED_LINK,
  INVALID_LINK,
  SETUP_LINK_STATUS,
  SETUP_ROW_INVITE,
  classifySetupRow,
  deadLinkResponse,
  readSetupToken,
  setUpResponse,
} from "../setup-link";
import { findMemberInvite } from "../member-invite";
import type { VerifyTokenResponse } from "../setup-response";
import { recordsIntegrationEnabled } from "@/lib/integrations/records/enabled";
import { churchName, intakeOnFor } from "@/lib/integrations/records/intake";

const logAccountLookup = (error: unknown) =>
  logError("Setup link: account lookup failed", error, { route: "/api/auth/verify-token" });

export async function POST(request: Request) {
  const token = readSetupToken(await request.json().catch(() => null));
  if (!token) {
    return NextResponse.json(INVALID_LINK, { status: 404 });
  }

  const supabase = await createServiceClient();

  // org-anchor: signup_token resolves the org; org_id is unknown until this
  // row returns it (docs/security/service-role-inventory.md).
  // The service client bypasses RLS, so the token row is the org anchor for
  // this pre-login flow. handle_new_user() does not simply re-read this row:
  // it matches lower(email) across access_requests ∪ family_invites and
  // raises TN002 if that union spans more than one org (see
  // supabase/schema.sql) — a stronger, and more surprising, guarantee than
  // "reads the same row".
  const { data, error } = await supabase
    .from("access_requests")
    .select(`name, email, status, token_expires_at, org_id, ${SETUP_ROW_INVITE}`)
    .eq("signup_token", token)
    .eq("status", SETUP_LINK_STATUS)
    .maybeSingle();

  if (error) {
    logError("Signup token lookup failed", error, { route: "/api/auth/verify-token" });
    return NextResponse.json(INVALID_LINK, { status: 404 });
  }

  const link = classifySetupRow(data);
  if (link.state === "unknown") {
    const memberInvite = await findMemberInvite(supabase, token);
    if (memberInvite.state === "live") {
      return NextResponse.json<VerifyTokenResponse>({
        name: memberInvite.invite.name,
        email: memberInvite.invite.email,
        shareWith: await shareWith(memberInvite.invite.orgId),
      });
    }
    if (memberInvite.state === "used") return setUpResponse();
    if (memberInvite.state === "expired") return NextResponse.json(EXPIRED_LINK, { status: 410 });
    if (memberInvite.state === "error") return NextResponse.json(INVALID_LINK, { status: 404 });
  }
  if (link.state !== "live") {
    return deadLinkResponse(supabase.auth.admin, token, link.state === "expired", logAccountLookup);
  }

  return NextResponse.json<VerifyTokenResponse>({
    name: link.row.name,
    email: link.row.email,
    shareWith: await shareWith(link.row.org_id),
  });
}

/** The church's name when it sends new people to its records. A failed read leaves the box out. */
async function shareWith(orgId: string): Promise<string | undefined> {
  if (!recordsIntegrationEnabled()) return undefined;
  try {
    return (await intakeOnFor(orgId)) ? await churchName(orgId) : undefined;
  } catch (err) {
    logError("Setup link: church records sending read failed", err, { route: "/api/auth/verify-token", ids: { org: orgId } });
    return undefined;
  }
}
