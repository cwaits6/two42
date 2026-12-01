import { NextResponse } from "next/server";
import { SETUP_LINK_STATUS } from "@/app/api/auth/setup-link";
import { isUuid } from "@/lib/groups/active";
import { logError } from "@/lib/log";
import { resolveRequestOrgId } from "@/lib/org";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { RevokeInviteResponse } from "./response";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const failed = () => NextResponse.json({ error: "Couldn't revoke the link." }, { status: 500 });

/**
 * Revokes an invite link and expires the account setup links people got from
 * it and have not used yet. Revoking it again repeats both writes, so a retry
 * after a failed second write finishes it.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ inviteId: string }> }) {
  const { inviteId } = await params;
  if (!isUuid(inviteId)) return notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = await resolveRequestOrgId(supabase, { label: "Group invite revoke" });
  if (!orgId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ids = { invite: inviteId, org: orgId };

  // The request client revokes so the invite's RLS policies decide who may.
  const now = new Date().toISOString();
  const { data: revoked, error: revokeError } = await supabase
    .from("group_invites")
    .update({ revoked_at: now })
    .eq("id", inviteId)
    .eq("org_id", orgId)
    .select("revoked_at");
  if (revokeError) {
    logError("Group invite revoke: revoking the link failed", revokeError, { route: "/api/group-invites/[inviteId]/revoke", ids });
    return failed();
  }

  const revokedAt = revoked?.[0]?.revoked_at;
  if (!revokedAt) return notFound();

  // Member managers cannot update access_requests, so this write needs the
  // service client; the caller's permission was proved by the revoke above.
  const service = await createServiceClient();
  const { error: expireError } = await service
    .from("access_requests")
    .update({ token_expires_at: now })
    .eq("org_id", orgId)
    .eq("group_invite_id", inviteId)
    .eq("status", SETUP_LINK_STATUS)
    .not("signup_token", "is", null)
    .or(`token_expires_at.is.null,token_expires_at.gt.${now}`);
  if (expireError) {
    logError("Group invite revoke: expiring its setup links failed", expireError, { route: "/api/group-invites/[inviteId]/revoke", ids });
    return failed();
  }

  return NextResponse.json<RevokeInviteResponse>({ revoked_at: revokedAt });
}
