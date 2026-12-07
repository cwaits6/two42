import { NextResponse } from "next/server";
import { siteConfig } from "@/lib/config";
import { resolveEmailBranding } from "@/lib/email/identity";
import { reserveEmailQuota } from "@/lib/email/quota";
import { sendGroupInviteEmail } from "@/lib/email/resend";
import { EMAIL, EMAIL_MAX_LENGTH } from "@/lib/email/address";
import { isUuid } from "@/lib/groups/active";
import { logError, logWarn } from "@/lib/log";
import { hashToken, mintToken } from "@/lib/members/accountRequests";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import {
  INVITE_DECLINED,
  INVITE_ELSEWHERE,
  INVITE_HAS_ACCOUNT,
  INVITE_IN_USE,
  INVITE_LIMIT,
  INVITE_NOT_SENT,
  INVITE_SETTING_UP,
  type MemberAccountResponse,
} from "../response";


const json = (body: MemberAccountResponse, status: number) =>
  NextResponse.json<MemberAccountResponse>(body, { status });
const emailError = (error: string, status = 400) => json({ field: "email", error }, status);
const failed = () => json({ error: "Could not send the invite." }, 500);

/**
 * Invites a member without an account to two42. The database function decides
 * who may invite and which addresses are refused, on the caller's own client.
 * The link's token is minted here and its hash is set on the service client
 * once the email has left, so the caller's session can neither choose nor read
 * it, and a link sent earlier to the same address works until then. A new
 * request whose email never left is withdrawn. The address and the token are
 * never logged.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ groupId: string; profileId: string }> },
) {
  const { groupId, profileId } = await params;
  if (!isUuid(groupId) || !isUuid(profileId)) return json({ error: "Not found" }, 404);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  if (!email || email.length > EMAIL_MAX_LENGTH || !EMAIL.test(email)) {
    return emailError("Enter a valid email address.");
  }

  const orgId = await resolveRequestOrgId(supabase, { label: "Invite member without an account" });
  if (!orgId) return json({ error: "Unauthorized" }, 401);

  const { data, error } = await supabase.rpc("member_without_account_invite", {
    _group_id: groupId,
    _profile_id: profileId,
    _email: email,
  });
  if (error) {
    switch (error.code) {
      case "MA001":
        return json({ error: "Forbidden" }, 403);
      case "MA002":
        return json({ error: "Not found" }, 404);
      case "MA003":
        return emailError(INVITE_HAS_ACCOUNT, 409);
      case "MA004":
        return emailError("Enter a valid email address.");
      case "MA005":
        return emailError(INVITE_DECLINED, 409);
      case "MA006":
      case "NA003":
        return emailError(INVITE_IN_USE, 409);
      case "MA007":
        return json({ error: INVITE_SETTING_UP }, 409);
      case "MA008":
        return emailError(INVITE_ELSEWHERE, 409);
      default:
        logError("Invite member without an account: opening the request failed", error, {
          route: "/api/groups/[groupId]/members/[profileId]/invite",
          ids: { user: user.id, group: groupId, profile: profileId, org: orgId },
        });
        return failed();
    }
  }
  const row = data?.[0];
  // The function pins the group's org to the caller's; a row from any other org is not this request's.
  if (!row || row.request_org_id !== orgId) {
    logError("Invite member without an account: the request came back without a row", undefined, {
      route: "/api/groups/[groupId]/members/[profileId]/invite",
      ids: { user: user.id, group: groupId, profile: profileId, org: orgId },
    });
    return failed();
  }
  const ids = { user: user.id, group: groupId, profile: profileId, org: orgId, request: row.request_id };

  // A request opened here for an email that never left is removed. One that was
  // already open keeps the link sent before, and the database keeps one that
  // another send armed in the meantime.
  async function withdraw() {
    if (!row!.fresh) return;
    const { error: withdrawError } = await supabase.rpc("member_account_request_withdraw", {
      _request_id: row!.request_id,
    });
    if (withdrawError) {
      logError("Invite member without an account: withdrawing an unsent request failed", withdrawError, {
        route: "/api/groups/[groupId]/members/[profileId]/invite",
        ids,
      });
    }
  }

  if (!(await reserveEmailQuota(orgId, 1))) {
    await withdraw();
    logWarn("Invite member without an account: daily email limit reservation refused", undefined, {
      route: "/api/groups/[groupId]/members/[profileId]/invite",
      ids,
    });
    return json({ error: INVITE_LIMIT }, 429);
  }

  const token = mintToken();
  try {
    await sendGroupInviteEmail(
      email,
      row.first_name || "there",
      row.group_name,
      `${siteConfig.url}/setup-account?token=${token}`,
      await resolveEmailBranding(orgId),
    );
  } catch (sendError) {
    logError("Invite member without an account: the email failed", sendError, { route: "/api/groups/[groupId]/members/[profileId]/invite", ids });
    await withdraw();
    return json({ error: INVITE_NOT_SENT }, 500);
  }

  const service = await createServiceClient();
  const { error: armError } = await service.rpc("member_account_invite_arm", {
    _request_id: row.request_id,
    _org_id: orgId,
    _token_hash: hashToken(token),
  });
  if (armError) {
    logError("Invite member without an account: setting the link's token failed", armError, {
      route: "/api/groups/[groupId]/members/[profileId]/invite",
      ids,
    });
    await withdraw();
    return failed();
  }

  return json({ sent: true }, 200);
}
