import { NextResponse } from "next/server";
import { PASSWORD_AUTH_ERRORS } from "@/app/(auth)/_components/passwordRules";
import { groupPath } from "@/lib/groups/active";
import { recordsIntegrationEnabled } from "@/lib/integrations/records/enabled";
import { recordConsent } from "@/lib/integrations/records/intake";
import { logError } from "@/lib/log";
import { hashToken, isAccountRequestToken } from "@/lib/members/accountRequests";
import type { createServiceClient } from "@/lib/supabase/server";
import { EXPIRED_LINK, accountExistsResponse, setUpResponse } from "./setup-link";
import type { SetupAccountResponse } from "./setup-response";

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>;

export interface LiveMemberInvite {
  id: string;
  orgId: string;
  memberId: string;
  groupId: string;
  email: string;
  name: string;
}

export type MemberInvite =
  | { state: "none" }
  | { state: "error" }
  | { state: "used" }
  | { state: "expired" }
  | { state: "live"; invite: LiveMemberInvite };

/**
 * The invite a setup link was sent for when the link belongs to a member
 * without an account rather than to a new person. Such a link gives that
 * member's own auth user a sign-in, so no second person is created.
 */
export async function findMemberInvite(
  service: ServiceClient,
  token: string,
  now: Date = new Date(),
): Promise<MemberInvite> {
  if (!isAccountRequestToken(token)) return { state: "none" };

  // org-anchor: the token's hash resolves the org; org_id is unknown until
  // this row returns it (docs/security/service-role-inventory.md).
  const { data: row, error } = await service
    .from("member_account_requests")
    .select("id, org_id, member_id, group_id, email, expires_at, used_at")
    .eq("token_hash", hashToken(token))
    .eq("kind", "invite")
    .maybeSingle();
  if (error) {
    logError("Setup link: member invite lookup failed", error);
    return { state: "error" };
  }
  if (!row || !row.email) return { state: "none" };
  if (row.used_at) return { state: "used" };
  if (new Date(row.expires_at) <= now) return { state: "expired" };

  const { data: member, error: memberError } = await service
    .from("profiles")
    .select("first_name, last_name, preferred_name, email, has_login")
    .eq("id", row.member_id)
    .eq("org_id", row.org_id)
    .maybeSingle();
  if (memberError) {
    logError("Setup link: member lookup failed", memberError, { ids: { request: row.id, org: row.org_id } });
    return { state: "error" };
  }
  // An address edited since the invite was sent is not the one this link was mailed to.
  if (!member || member.has_login || member.email?.toLowerCase() !== row.email.toLowerCase()) {
    return { state: "expired" };
  }

  return {
    state: "live",
    invite: {
      id: row.id,
      orgId: row.org_id,
      memberId: row.member_id,
      groupId: row.group_id,
      email: row.email,
      name: [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(" "),
    },
  };
}

const NO_SIGN_IN = "876000h";
// The database's refusals: the invite is gone, replaced, expired or held under
// another claim, or the member's address changed (MC001); another setup holds
// it (MC003); it is used (MC004).
const REFUSED = "MC001";
const HELD = "MC003";
const USED = "MC004";

/**
 * Gives the invited member's auth user the address and a password, then marks
 * the member as an account. The setup first claims the invite under the token
 * it validated, so while it runs nothing can replace that token, change the
 * member's address or start a second setup. The invite is used up last, so a
 * failure before that releases the claim and leaves the link live for a retry.
 */
export async function setUpInvitedMember(
  service: ServiceClient,
  invite: LiveMemberInvite,
  token: string,
  password: string,
  share: boolean,
): Promise<NextResponse> {
  const ids = { user: invite.memberId, request: invite.id, org: invite.orgId };
  const failed = () =>
    NextResponse.json<SetupAccountResponse>({ error: "Couldn't create your account." }, { status: 500 });

  const { data: claimRows, error: claimError } = await service.rpc("member_account_invite_claim", {
    _request_id: invite.id,
    _org_id: invite.orgId,
    _token_hash: hashToken(token),
  });
  if (claimError) {
    if (claimError.code === USED) return setUpResponse();
    if (claimError.code === REFUSED) return NextResponse.json<SetupAccountResponse>(EXPIRED_LINK, { status: 410 });
    // 429 asks the person to wait a minute and try again.
    if (claimError.code === HELD) {
      return NextResponse.json<SetupAccountResponse>({ error: "Couldn't create your account." }, { status: 429 });
    }
    logError("Setup account: holding the member invite failed", claimError, { route: "/api/auth/setup-account", ids });
    return failed();
  }
  const claimed = claimRows?.[0];
  if (!claimed?.claim) {
    logError("Setup account: holding the member invite returned no claim", undefined, { route: "/api/auth/setup-account", ids });
    return failed();
  }
  let claim: string = claimed.claim;

  // A failed release only keeps the link busy until the hold lapses.
  const release = async () => {
    const { error } = await service.rpc("member_account_invite_release", {
      _request_id: invite.id,
      _org_id: invite.orgId,
      _claim: claim,
    });
    if (error) logError("Setup account: releasing the member invite failed", error, { route: "/api/auth/setup-account", ids });
  };

  const finished = async (): Promise<NextResponse> => {
    if (share && recordsIntegrationEnabled()) {
      await recordConsent(invite.orgId, invite.memberId).catch((err) =>
        logError("Setup account: saving the records consent failed", err, { route: "/api/auth/setup-account", ids }),
      );
    }
    return NextResponse.json<SetupAccountResponse>({ redirect: groupPath(claimed.invite_group_id, "/dashboard") });
  };

  /**
   * Takes back the sign-in a setup that did not finish may have given. The
   * fence answers whether it finished after all, and otherwise swaps the claim
   * so no completion of this request lands after the ban, while still keeping
   * every other setup out. With no answer from it nothing is banned: the
   * person cannot have finished, the link stays unused, and opening it again
   * repeats the setup once the hold lapses.
   */
  const takeBack = async (): Promise<NextResponse> => {
    const { data: fence, error: fenceError } = await service.rpc("member_account_invite_fence", {
      _request_id: invite.id,
      _org_id: invite.orgId,
      _claim: claim,
    });
    if (fenceError) {
      logError("Setup account: fencing the member invite failed", fenceError, { route: "/api/auth/setup-account", ids });
      return failed();
    }
    if (fence === null) return finished();
    claim = fence;
    const { error: banError } = await service.auth.admin.updateUserById(invite.memberId, {
      ban_duration: NO_SIGN_IN,
    });
    if (banError) logError("Setup account: taking the sign-in back failed", banError, { route: "/api/auth/setup-account", ids });
    await release();
    return failed();
  };

  const { error: updateError } = await service.auth.admin.updateUserById(invite.memberId, {
    email: claimed.invite_email,
    password,
    email_confirm: true,
    ban_duration: "none",
  });
  if (updateError) {
    // A refused Auth write gave no sign-in; any other failure may have, and
    // takeBack() decides whether to take it back.
    if (updateError.code === "email_exists" || updateError.code === "weak_password") {
      await release();
      if (updateError.code === "email_exists") return accountExistsResponse();
      return NextResponse.json<SetupAccountResponse>(
        { field: "password", error: PASSWORD_AUTH_ERRORS.weak_password },
        { status: 400 },
      );
    }
    logError("Setup account: giving the member a sign-in failed", updateError, { route: "/api/auth/setup-account", ids });
    return takeBack();
  }

  const complete = () =>
    service.rpc("member_account_invite_complete", { _request_id: invite.id, _org_id: invite.orgId, _claim: claim });
  let { error: completeError } = await complete();
  if (completeError && completeError.code !== REFUSED) {
    // An error other than a refusal can arrive after the write committed.
    // Repeating it under the same claim is safe.
    logError("Setup account: finishing the member invite failed, trying once more", completeError, { route: "/api/auth/setup-account", ids });
    ({ error: completeError } = await complete());
  }
  if (completeError) {
    logError("Setup account: finishing the member invite failed", completeError, { route: "/api/auth/setup-account", ids });
    return takeBack();
  }

  return finished();
}
