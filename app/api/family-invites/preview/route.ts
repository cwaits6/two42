import { NextResponse } from "next/server";
import { householdInviteVerdict } from "@/app/join/family/[token]/joinVerdict";
import { clientAddress, createAttemptLimiter } from "@/lib/attemptLimit";
import { isUuid } from "@/lib/groups/active";
import {
  HOUSEHOLD_INVITE_INVALID_TEXT,
  JOIN_ATTEMPTS,
  JOIN_TRIES_TEXT,
  JOIN_WINDOW_MINUTES,
} from "@/lib/groups/invites";
import { loadHouseholdInvite } from "@/lib/households/inviteLookup";
import { logError, logWarn } from "@/lib/log";
import { getOptionalUser } from "@/lib/supabase/current-user";
import { createClient } from "@/lib/supabase/server";

const LOAD_FAILED = "Couldn't load this invite.";

const previewAttempts = createAttemptLimiter({
  limit: JOIN_ATTEMPTS * 4,
  windowMs: JOIN_WINDOW_MINUTES * 60 * 1000,
});

/** What the preview answers the phone app, which shows the same steps as the household join page. */
export type HouseholdInvitePreview =
  | {
      memberName: string;
      familyName: string | null;
      /** The address the invite was sent to, shown on the request form; only to a signed-out caller. */
      inviteEmail?: string;
      viewer: "signed_out" | "different_account" | "other_household" | "can_join";
    }
  | { error: string };

const invalid = () =>
  NextResponse.json<HouseholdInvitePreview>({ error: HOUSEHOLD_INVITE_INVALID_TEXT }, { status: 404 });

/**
 * POST /api/family-invites/preview — { token }. The household join page's
 * lookup for the phone app. The token rides in the body so it stays out of
 * request logs. A signed-in caller is read from their bearer token, and the
 * verdict is the one the page and the join route share.
 */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const raw = body && typeof body === "object" ? (body as { token?: unknown }).token : undefined;
  const token = typeof raw === "string" ? raw.trim() : "";
  // Checked before the limiter so a malformed token never becomes a key it keeps.
  if (!isUuid(token)) return invalid();
  // A uuid matches in any letter case, so the key must not give each case variant its own count.
  if (!previewAttempts.take(`${token.toLowerCase()}|${clientAddress(request)}`)) {
    logWarn("family-invites/preview: too many tries from one address", undefined, { route: "/api/family-invites/preview" });
    return NextResponse.json<HouseholdInvitePreview>({ error: JOIN_TRIES_TEXT }, { status: 429 });
  }

  const lookup = await loadHouseholdInvite(token);
  if (lookup.kind === "error") {
    logError("family-invites/preview: invite lookup failed", lookup.error, { route: "/api/family-invites/preview" });
    return NextResponse.json<HouseholdInvitePreview>({ error: LOAD_FAILED }, { status: 500 });
  }
  if (lookup.kind === "invalid") return invalid();
  const { invite, member, familyName, memberName } = lookup.live;

  const user = await getOptionalUser();
  if (!user) {
    return NextResponse.json<HouseholdInvitePreview>({
      memberName,
      familyName,
      inviteEmail: invite.invite_email,
      viewer: "signed_out",
    });
  }

  const { data: profile, error: profileError } = await (await createClient())
    .from("profiles")
    .select("org_id, role, family_id")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    logError("family-invites/preview: viewer lookup failed", profileError, { route: "/api/family-invites/preview" });
    return NextResponse.json<HouseholdInvitePreview>({ error: LOAD_FAILED }, { status: 500 });
  }

  const verdict = householdInviteVerdict({ invite, member, profile, user });
  if (verdict === "joined" || verdict === "invalid" || familyName === null) return invalid();
  return NextResponse.json<HouseholdInvitePreview>({
    memberName,
    familyName,
    viewer: verdict === "joinable" ? "can_join" : verdict,
  });
}
