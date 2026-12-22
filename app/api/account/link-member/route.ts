import { NextResponse } from "next/server";
import { clientAddress, createAttemptLimiter } from "@/lib/attemptLimit";
import { groupPath, isUuid } from "@/lib/groups/active";
import { logError, logWarn } from "@/lib/log";
import { hashToken, isAccountRequestToken } from "@/lib/members/accountRequests";
import {
  LINK_ATTEMPTS,
  LINK_INVALID_TEXT,
  LINK_TRIES_TEXT,
  LINK_WINDOW_MINUTES,
  type LinkMemberResponse,
} from "@/lib/members/linkAccount";
import { resolveRequestOrgId } from "@/lib/org";
import { removeAvatarObjects } from "@/lib/storage/delete";
import { createClient } from "@/lib/supabase/server";


const linkAttempts = createAttemptLimiter({
  limit: LINK_ATTEMPTS,
  windowMs: LINK_WINDOW_MINUTES * 60 * 1000,
});

const json = (body: LinkMemberResponse, status: number) =>
  NextResponse.json<LinkMemberResponse>(body, { status });
const invalid = () => json({ error: LINK_INVALID_TEXT }, 404);

/**
 * POST /api/account/link-member — { token, action, householdId }
 *
 * The account holder's answer to a request to link a member without an
 * account to their account. Both answers run on the caller's own client, so
 * the session is the only identity the database function sees: it refuses
 * anyone but the account the request names. Confirming moves the member's
 * groups, teams and serving dates and deletes the member; declining deletes
 * the request. householdId is the household the page named: the database only
 * compares it with the member's own, so it can't choose one. The token is
 * never logged.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    action?: unknown;
    householdId?: unknown;
  } | null;
  const token = body?.token;
  const action = body?.action;
  const householdId = body?.householdId;
  if (!isAccountRequestToken(token) || (action !== "confirm" && action !== "decline")) return invalid();

  const tokenHash = hashToken(token);
  if (!linkAttempts.take(`${tokenHash}|${clientAddress(request)}`)) {
    logWarn("Link member: too many tries from one address", undefined, { route: "/api/account/link-member" });
    return json({ error: LINK_TRIES_TEXT }, 429);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  if (action === "decline") {
    const { error } = await supabase.rpc("member_without_account_link_decline", { _token_hash: tokenHash });
    if (error) {
      if (error.code === "ML001") return invalid();
      logError("Link member: declining failed", error, { route: "/api/account/link-member", ids: { user: user.id } });
      return json({ error: "Could not save your answer." }, 500);
    }
    return json({ declined: true }, 200);
  }

  const { data, error } = await supabase.rpc("member_without_account_link_confirm", {
    _token_hash: tokenHash,
    ...(typeof householdId === "string" && isUuid(householdId) ? { _household_id: householdId } : {}),
  });
  if (error) {
    if (error.code === "ML001") return invalid();
    logError("Link member: confirming failed", error, { route: "/api/account/link-member", ids: { user: user.id } });
    return json({ error: "Could not link this member." }, 500);
  }
  const row = data?.[0];

  // The link is already committed, so a photo left behind is reported and never fails the answer.
  const photoKeys = row?.photo_keys ?? [];
  if (photoKeys.length > 0) {
    const orgId = await resolveRequestOrgId(supabase, { label: "Link member" });
    const left = orgId ? await removeAvatarObjects(orgId, photoKeys) : photoKeys;
    if (left.length > 0) {
      logError("Link member: the member's photo is still stored", undefined, {
        route: "/api/account/link-member",
        ids: { user: user.id, org: orgId ?? undefined, keys: left.length },
      });
    }
  }

  return json({ redirect: row?.request_group_id ? groupPath(row.request_group_id, "/dashboard") : "/dashboard" }, 200);
}
