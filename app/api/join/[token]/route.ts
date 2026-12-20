import crypto from "crypto";
import { NextResponse } from "next/server";
import { clientAddress, createAttemptLimiter } from "@/lib/attemptLimit";
import { EMAIL, EMAIL_MAX_LENGTH } from "@/lib/branding";
import { sendSetupLinkEmail } from "@/lib/email/setupLink";
import { isUuid } from "@/lib/groups/active";
import {
  INVITE_INVALID_TEXT,
  JOIN_ATTEMPTS,
  JOIN_TRIES_TEXT,
  JOIN_WINDOW_MINUTES,
  type JoinReply,
} from "@/lib/groups/invites";
import { groupInviteViewer, loadGroupInvite, type GroupInviteViewer } from "@/lib/groups/inviteLookup";
import { getOptionalUser } from "@/lib/supabase/current-user";
import type { Database } from "@/lib/supabase/database.types";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { logError, logWarn } from "@/lib/log";

const SIGNUP_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const joinAttempts = createAttemptLimiter({
  limit: JOIN_ATTEMPTS,
  windowMs: JOIN_WINDOW_MINUTES * 60 * 1000,
});

// Its own count, so opening the link never uses up the tries for sending the form.
const previewAttempts = createAttemptLimiter({
  limit: JOIN_ATTEMPTS * 4,
  windowMs: JOIN_WINDOW_MINUTES * 60 * 1000,
});

/** The join page's words when the invite can't be read. */
const LOAD_FAILED = "Couldn't load this invite.";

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
 * redeem RPC writes the access request and the use row, and decides from
 * the church's invite link setting whether the person is let in now. When
 * they are, this route mails the signup token it minted, and clears it
 * again if the mail never left, so the person can simply submit the form
 * once more. An email over the platform's email quota waits in the queue,
 * so that reply always says `emailSent: true`. When the church asks a church
 * admin first, the RPC stored no token and this route mails nothing: the
 * reply says `pending`. Neither the email address nor the network address
 * is ever logged.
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

  // Anything but the RPC's own "let in now" waits for someone's approval, so
  // an outcome this route doesn't know never mails a setup link.
  if (row.outcome !== "signup_sent") {
    if (row.outcome === "awaiting_leader") {
      return NextResponse.json<JoinReply>({ success: true, emailSent: false, pending: true, awaiting: "leader" });
    }
    if (row.outcome !== "requested") {
      logError("Join route: redeem returned an unknown outcome", undefined, { route: "/api/join/[token]" });
      return NextResponse.json<JoinReply>({ error: "Failed to process the invite" }, { status: 500 });
    }
    return NextResponse.json<JoinReply>({ success: true, emailSent: false, pending: true });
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

  // Someone already approved keeps that approval, so the group the RPC
  // returns can be another than this link's, or none.
  const groupName: string | null = row.group_name ?? null;
  try {
    await sendSetupLinkEmail({ orgId: row.org_id, email, name, groupName, signupToken });
  } catch (sendError) {
    logError("Join route: setup email failed for access_requests row", sendError, { route: "/api/join/[token]", ids: { accessRequest: row.access_request_id } });
    await clearToken();
    return NextResponse.json<JoinReply>(
      { error: "We couldn't send the email right now. Try again in a few minutes." },
      { status: 500 },
    );
  }

  return NextResponse.json<JoinReply>({ success: true, emailSent: true, groupName });
}

/** What GET /api/join/[token] answers the phone app, which shows the same steps as the join page. */
export type JoinPreview =
  | {
      groupId: string;
      groupName: string;
      orgName: string;
      /** The link asks before letting people in; absent from older servers' answers. */
      asksFirst: boolean;
      viewer: "signed_out" | GroupInviteViewer;
    }
  | { error: string };

/**
 * GET /api/join/[token] — the join page's lookup for the phone app: the
 * group and church a live invite names, and which step the caller sees. A
 * dead link answers the one invalid message; a signed-in caller is read from
 * their bearer token, and their own rows are read as them.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isUuid(token)) return invalid();
  // A uuid matches in any letter case, so the key must not give each case variant its own count.
  if (!previewAttempts.take(`${token.toLowerCase()}|${clientAddress(request)}`)) {
    logWarn("Join route: too many previews from one address", undefined, { route: "/api/join/[token]" });
    return NextResponse.json<JoinPreview>({ error: JOIN_TRIES_TEXT }, { status: 429 });
  }

  const lookup = await loadGroupInvite(token);
  if (lookup.kind === "error") {
    logError("Join route: invite lookup failed", lookup.error, { route: "/api/join/[token]", step: lookup.step });
    return NextResponse.json<JoinPreview>({ error: LOAD_FAILED }, { status: 500 });
  }
  if (lookup.kind === "invalid") return invalid();
  const { invite } = lookup;
  const shown = {
    groupId: invite.groupId,
    groupName: invite.groupName,
    orgName: invite.orgName,
    asksFirst: invite.asksFirst,
  };

  const user = await getOptionalUser();
  if (!user) return NextResponse.json<JoinPreview>({ ...shown, viewer: "signed_out" });

  const supabase = await createClient();
  const [{ data: profile, error: profileError }, { data: membership, error: membershipError }] = await Promise.all([
    supabase.from("profiles").select("org_id, role").eq("id", user.id).maybeSingle(),
    supabase.from("group_members").select("id").eq("group_id", invite.groupId).eq("profile_id", user.id).maybeSingle(),
  ]);
  if (profileError || membershipError) {
    logError("Join route: viewer lookup failed", profileError ?? membershipError, { route: "/api/join/[token]" });
    return NextResponse.json<JoinPreview>({ error: LOAD_FAILED }, { status: 500 });
  }
  return NextResponse.json<JoinPreview>({ ...shown, viewer: groupInviteViewer(invite, profile, membership) });
}
