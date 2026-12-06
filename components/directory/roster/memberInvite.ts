import {
  INVITE_DECLINED,
  INVITE_ELSEWHERE,
  INVITE_HAS_ACCOUNT,
  INVITE_IN_USE,
  INVITE_LIMIT,
  INVITE_NOT_SENT,
  INVITE_SETTING_UP,
  type MemberAccountResponse,
} from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { failureMessage } from "@/lib/errorCopy";

export const INVALID_EMAIL = "Enter a valid email address.";

// The route's answers that are shown as sent. Anything else it says is
// replaced with fixed copy, so no other server text reaches the person.
const REFUSALS = new Set([
  INVALID_EMAIL,
  INVITE_HAS_ACCOUNT,
  INVITE_DECLINED,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_LIMIT,
  INVITE_ELSEWHERE,
  INVITE_SETTING_UP,
]);

export type MemberInviteResult = { sent: true } | { sent: false; error: string; field?: "email" };

/** Sends a member without an account the email that sets up their account. */
export async function sendMemberInvite(groupId: string, profileId: string, email: string): Promise<MemberInviteResult> {
  let response: Response;
  let body: MemberAccountResponse;
  try {
    response = await fetch(`/api/groups/${groupId}/members/${profileId}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    body = (await response.json()) as MemberAccountResponse;
  } catch {
    return { sent: false, error: failureMessage("send the invite", "network") };
  }
  if (response.ok && body.sent) return { sent: true };
  return {
    sent: false,
    error: body.error && REFUSALS.has(body.error) ? body.error : failureMessage("send the invite", response.status),
    ...(body.field === "email" ? { field: "email" as const } : {}),
  };
}
