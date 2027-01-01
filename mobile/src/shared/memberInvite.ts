// Copied from components/directory/roster/memberInvite.ts in the web app; keep the two in step.
import {
  INVITE_DECLINED,
  INVITE_ELSEWHERE,
  INVITE_HAS_ACCOUNT,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_SETTING_UP,
} from "./memberAccountResponse";

export const INVALID_EMAIL = "Enter a valid email address.";

// The route's answers that are shown as sent. Anything else it says is
// replaced with fixed copy, so no other server text reaches the person.
export const REFUSALS = new Set([
  INVALID_EMAIL,
  INVITE_HAS_ACCOUNT,
  INVITE_DECLINED,
  INVITE_IN_USE,
  INVITE_NOT_SENT,
  INVITE_ELSEWHERE,
  INVITE_SETTING_UP,
]);

export type MemberInviteResult = { sent: true } | { sent: false; error: string; field?: "email" };
