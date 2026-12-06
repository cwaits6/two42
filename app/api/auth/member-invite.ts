import { NextResponse } from "next/server";
import { PASSWORD_AUTH_ERRORS } from "@/app/(auth)/_components/passwordRules";
import { groupPath } from "@/lib/groups/active";
import { recordsIntegrationEnabled } from "@/lib/integrations/records/enabled";
import { recordConsent } from "@/lib/integrations/records/intake";
import { logError } from "@/lib/log";
import { hashToken, isAccountRequestToken } from "@/lib/members/accountRequests";
import type { createServiceClient } from "@/lib/supabase/server";
import { accountExistsResponse } from "./setup-link";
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
// The completion function's one refusal: the request is gone or expired, or the member's address changed.
const REFUSED = "MC001";

/**
 * Gives the invited member's auth user the address and password, then marks
 * the member as an account. The invite is used up last, so a failure before
 * that leaves the link live and a retry repeats steps that are safe to repeat.
 */
export async function setUpInvitedMember(
  service: ServiceClient,
  invite: LiveMemberInvite,
  password: string,
  share: boolean,
): Promise<NextResponse> {
  const ids = { user: invite.memberId, request: invite.id, org: invite.orgId };
  const failed = () =>
    NextResponse.json<SetupAccountResponse>({ error: "Couldn't create your account." }, { status: 500 });

  const { error: updateError } = await service.auth.admin.updateUserById(invite.memberId, {
    email: invite.email,
    password,
    email_confirm: true,
    ban_duration: "none",
  });
  if (updateError) {
    if (updateError.code === "email_exists") return accountExistsResponse();
    if (updateError.code === "weak_password") {
      return NextResponse.json<SetupAccountResponse>(
        { field: "password", error: PASSWORD_AUTH_ERRORS.weak_password },
        { status: 400 },
      );
    }
    logError("Setup account: giving the member a sign-in failed", updateError, { route: "/api/auth/setup-account", ids });
    return failed();
  }

  const complete = () =>
    service.rpc("member_account_invite_complete", { _request_id: invite.id, _org_id: invite.orgId });
  // Whether the profile says setup finished; null when it cannot be read.
  const readFinished = async (): Promise<boolean | null> => {
    const { data: member, error: memberError } = await service
      .from("profiles")
      .select("has_login")
      .eq("id", invite.memberId)
      .eq("org_id", invite.orgId)
      .maybeSingle();
    if (memberError || !member) {
      logError("Setup account: reading whether the member invite finished failed", memberError, {
        route: "/api/auth/setup-account",
        ids,
      });
      return null;
    }
    return member.has_login;
  };
  let { error: completeError } = await complete();
  if (completeError && completeError.code !== REFUSED) {
    // An error other than a refusal can arrive after the write committed.
    // Repeating the call is safe and answers whether it did, so an account
    // that finished setup is never banned below.
    logError("Setup account: finishing the member invite failed, trying once more", completeError, {
      route: "/api/auth/setup-account",
      ids,
    });
    ({ error: completeError } = await complete());
  }
  if (completeError && completeError.code !== REFUSED) {
    // Still no answer. A finished setup cannot be repaired from its used link,
    // so the sign-in is taken back only once the profile says it did not finish.
    const finished = await readFinished();
    if (finished === null) return failed();
    if (finished) completeError = null;
  }
  if (completeError) {
    logError("Setup account: finishing the member invite failed", completeError, { route: "/api/auth/setup-account", ids });
    // The profile still says the person cannot sign in, so the sign-in just given is taken back.
    const { error: banError } = await service.auth.admin.updateUserById(invite.memberId, {
      ban_duration: NO_SIGN_IN,
    });
    if (banError) {
      logError("Setup account: taking the sign-in back failed", banError, { route: "/api/auth/setup-account", ids });
      return failed();
    }
    // A second request on the same link can finish setup while this one is
    // failing, and a finished account cannot be repaired from its used link.
    if (await readFinished()) {
      const { error: liftError } = await service.auth.admin.updateUserById(invite.memberId, { ban_duration: "none" });
      if (liftError) {
        logError("Setup account: giving the sign-in back failed", liftError, { route: "/api/auth/setup-account", ids });
      }
    }
    return failed();
  }

  if (share && recordsIntegrationEnabled()) {
    await recordConsent(invite.orgId, invite.memberId).catch((err) =>
      logError("Setup account: saving the records consent failed", err, { route: "/api/auth/setup-account", ids }),
    );
  }

  return NextResponse.json<SetupAccountResponse>({ redirect: groupPath(invite.groupId, "/dashboard") });
}
