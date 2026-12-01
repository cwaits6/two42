import crypto from "crypto";
import { NextResponse } from "next/server";
import { clientAddress, createAttemptLimiter } from "@/lib/attemptLimit";
import { EMAIL, EMAIL_MAX_LENGTH } from "@/lib/branding";
import { siteConfig } from "@/lib/config";
import { resolveEmailBranding } from "@/lib/email/identity";
import { reserveEmailQuota } from "@/lib/email/quota";
import { sendGroupInviteEmail } from "@/lib/email/resend";
import { isUuid } from "@/lib/groups/active";
import {
  INVITE_INVALID_TEXT,
  JOIN_ATTEMPTS,
  JOIN_TRIES_TEXT,
  JOIN_WINDOW_MINUTES,
  type JoinReply,
} from "@/lib/groups/invites";
import type { Database } from "@/lib/supabase/database.types";
import { createServiceClient } from "@/lib/supabase/server";
import { logError, logWarn } from "@/lib/log";

const SIGNUP_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const joinAttempts = createAttemptLimiter({
  limit: JOIN_ATTEMPTS,
  windowMs: JOIN_WINDOW_MINUTES * 60 * 1000,
});

// A Response body can be sent once, so the dead-link reply is built per request.
function invalid() {
  return NextResponse.json<JoinReply>({ error: INVITE_INVALID_TEXT }, { status: 404 });
}
const CANNOT_SIGN_UP = {
  error: "We can't set up an account for that email address. If you already have an account, sign in and open this link again.",
};

type RedeemedRow = Database["public"]["Functions"]["group_invite_redeem"]["Returns"][number];

/**
 * POST /api/join/[token] — the new-person path of a group invite. The
 * redeem RPC writes the approved access request and the use row; this
 * route mints the signup token, mails it, and clears it again if the mail
 * never left, so the person can simply submit the form once more. When the
 * church's daily email limit is used up the person stays added and the
 * reply says `emailSent: false`; a failed quota check is treated the same. Neither the email address nor the network
 * address is ever logged.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isUuid(token)) return invalid();
  // A uuid matches in any letter case, so the key must not give each case variant its own count.
  if (!joinAttempts.take(`${token.toLowerCase()}|${clientAddress(request)}`)) {
    logWarn("Join route: too many tries from one address", undefined, { route: "/api/join/[token]" });
    return NextResponse.json<JoinReply>({ error: JOIN_TRIES_TEXT }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json<JoinReply>({ error: "Invalid JSON" }, { status: 400 });
  }
  // A body of `null` parses fine, so the shape check has to come after.
  const fields: { name?: unknown; email?: unknown } =
    typeof body === "object" && body !== null ? body : {};
  const name = typeof fields.name === "string" ? fields.name.trim() : "";
  const email = typeof fields.email === "string" ? fields.email.trim() : "";
  if (!name || !email || email.length > EMAIL_MAX_LENGTH || !EMAIL.test(email)) {
    return NextResponse.json<JoinReply>({ error: "Enter your name and a valid email address." }, { status: 400 });
  }

  const signupToken = crypto.randomBytes(32).toString("hex");
  const tokenExpiresAt = new Date(Date.now() + SIGNUP_TOKEN_TTL_MS).toISOString();

  const service = await createServiceClient();
  // org-anchor: the invite token resolves the org inside group_invite_redeem();
  // there is no org_id to pass. Every write after this scopes to the row it returns.
  const { data, error } = await service.rpc("group_invite_redeem", {
    _token: token,
    _name: name,
    _email: email,
    _signup_token: signupToken,
    _token_expires_at: tokenExpiresAt,
  });
  if (error) {
    switch (error.code) {
      case "GI001":
        return invalid();
      case "GI002":
        return NextResponse.json<JoinReply>({ error: "Enter your name and a valid email address." }, { status: 400 });
      case "GI003":
      case "GI004":
      case "GI006":
        return NextResponse.json<JoinReply>(CANNOT_SIGN_UP, { status: 409 });
      default:
        logError("Join route: redeem failed", error, { route: "/api/join/[token]" });
        return NextResponse.json<JoinReply>({ error: "Failed to process the invite" }, { status: 500 });
    }
  }
  const row: RedeemedRow | undefined = data?.[0];
  if (!row) {
    logError("Join route: redeem returned no row", undefined, { route: "/api/join/[token]" });
    return NextResponse.json<JoinReply>({ error: "Failed to process the invite" }, { status: 500 });
  }

  // A token nobody received must not stay live; the person resubmits and
  // the RPC mints a fresh one without a second use.
  async function clearToken() {
    const { error: clearError } = await service
      .from("access_requests")
      .update({ signup_token: null, token_expires_at: null })
      .eq("id", row!.access_request_id)
      .eq("org_id", row!.org_id);
    if (clearError) {
      logError(
        "Join route: setup email never sent AND the token could not be cleared; access_requests row holds an unsent token",
        clearError,
        { route: "/api/join/[token]", ids: { accessRequest: row!.access_request_id, org: row!.org_id } },
      );
    }
  }

  if (!(await reserveEmailQuota(row.org_id, 1))) {
    await clearToken();
    logWarn("Join route: setup email skipped, daily email limit reservation refused", undefined, {
      route: "/api/join/[token]",
      ids: { accessRequest: row.access_request_id, org: row.org_id },
    });
    return NextResponse.json<JoinReply>({ success: true, emailSent: false });
  }

  try {
    await sendGroupInviteEmail(
      email,
      name,
      row.group_name,
      `${siteConfig.url}/setup-account?token=${signupToken}`,
      await resolveEmailBranding(row.org_id),
    );
  } catch (sendError) {
    logError("Join route: setup email failed for access_requests row", sendError, { route: "/api/join/[token]", ids: { accessRequest: row.access_request_id } });
    await clearToken();
    return NextResponse.json<JoinReply>(
      { error: "We couldn't send the email right now. Try again in a few minutes." },
      { status: 500 },
    );
  }

  return NextResponse.json<JoinReply>({ success: true, emailSent: true });
}
