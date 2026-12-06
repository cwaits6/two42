import { NextResponse } from "next/server";
import { siteConfig } from "@/lib/config";
import { resolveEmailBranding } from "@/lib/email/identity";
import { reserveEmailQuota } from "@/lib/email/quota";
import { sendMemberLinkConfirmEmail } from "@/lib/email/resend";
import { isUuid } from "@/lib/groups/active";
import { logError, logWarn } from "@/lib/log";
import { hashToken, mintToken } from "@/lib/members/accountRequests";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { INVITE_LIMIT, INVITE_NOT_SENT, type MemberAccountResponse } from "../response";


const json = (body: MemberAccountResponse, status: number) =>
  NextResponse.json<MemberAccountResponse>(body, { status });
const failed = () => json({ error: "Could not send the request." }, 500);

/**
 * Asks an account holder to take over a member without an account. The
 * database function decides who may ask and that the account is in the same
 * church, on the caller's own client, and moves nothing. This route mints the
 * link's token and mails it to the account holder, whose confirmation is what
 * moves the member's groups, teams and serving dates. The request cannot be
 * answered until it is armed once the email has left, which is also what ends
 * an earlier request, so a resend that fails leaves the delivered link working.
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

  const body = (await request.json().catch(() => null)) as { accountId?: unknown } | null;
  const accountId = typeof body?.accountId === "string" ? body.accountId : "";
  if (!isUuid(accountId)) return json({ error: "Choose an account." }, 400);

  const orgId = await resolveRequestOrgId(supabase, { label: "Link member without an account" });
  if (!orgId) return json({ error: "Unauthorized" }, 401);

  const token = mintToken();
  const { data, error } = await supabase.rpc("member_without_account_link_request", {
    _group_id: groupId,
    _profile_id: profileId,
    _account_id: accountId,
    _token_hash: hashToken(token),
  });
  if (error) {
    switch (error.code) {
      case "ML002":
        return json({ error: "Forbidden" }, 403);
      case "ML003":
        return json({ error: "Not found" }, 404);
      case "ML004":
        return json({ error: "Choose an account in this church." }, 400);
      default:
        logError("Link member without an account: opening the request failed", error, {
          route: "/api/groups/[groupId]/members/[profileId]/link",
          ids: { user: user.id, group: groupId, profile: profileId, org: orgId },
        });
        return failed();
    }
  }
  const row = data?.[0];
  if (!row || row.request_org_id !== orgId) {
    logError("Link member without an account: the request came back without a row", undefined, {
      route: "/api/groups/[groupId]/members/[profileId]/link",
      ids: { user: user.id, group: groupId, profile: profileId, org: orgId },
    });
    return failed();
  }
  const ids = { user: user.id, group: groupId, profile: profileId, account: accountId, org: orgId, request: row.request_id };

  async function withdraw() {
    const { error: withdrawError } = await supabase.rpc("member_account_request_withdraw", {
      _request_id: row!.request_id,
    });
    if (withdrawError) {
      logError("Link member without an account: withdrawing an unsent request failed", withdrawError, {
        route: "/api/groups/[groupId]/members/[profileId]/link",
        ids,
      });
    }
  }

  // profiles.email is not readable on the caller's client. The function above
  // has already placed this account in the caller's org.
  const service = await createServiceClient();
  const { data: account, error: accountError } = await service
    .from("profiles")
    .select("email")
    .eq("id", accountId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (accountError || !account?.email) {
    logError("Link member without an account: reading the account's address failed", accountError, {
      route: "/api/groups/[groupId]/members/[profileId]/link",
      ids,
    });
    await withdraw();
    return failed();
  }

  if (!(await reserveEmailQuota(orgId, 1))) {
    await withdraw();
    logWarn("Link member without an account: daily email limit reservation refused", undefined, {
      route: "/api/groups/[groupId]/members/[profileId]/link",
      ids,
    });
    return json({ error: INVITE_LIMIT }, 429);
  }

  try {
    await sendMemberLinkConfirmEmail(
      account.email,
      {
        requesterName: row.requester_name || "A leader",
        memberName: row.member_name,
        groupName: row.group_name,
        confirmLink: `${siteConfig.url}/link-account/${token}`,
      },
      await resolveEmailBranding(orgId),
    );
  } catch (sendError) {
    logError("Link member without an account: the email failed", sendError, { route: "/api/groups/[groupId]/members/[profileId]/link", ids });
    await withdraw();
    return json({ error: INVITE_NOT_SENT }, 500);
  }

  const { error: armError } = await supabase.rpc("member_account_link_arm", { _request_id: row.request_id });
  if (armError) {
    logError("Link member without an account: making the link answerable failed", armError, {
      route: "/api/groups/[groupId]/members/[profileId]/link",
      ids,
    });
    await withdraw();
    return failed();
  }

  return json({ sent: true }, 200);
}
