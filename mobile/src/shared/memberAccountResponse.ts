// Copied from app/api/groups/[groupId]/members/[profileId]/response.ts in the web app; keep the two in step.
/** What the invite and link routes for a member without an account answer. */
export interface MemberAccountResponse {
  /** True once the email has left. */
  sent?: boolean;
  /** Set when the message belongs beside the email field. */
  field?: "email";
  error?: string;
}

export const INVITE_HAS_ACCOUNT =
  "That email already has a two42 account. Use Link to account instead.";
export const INVITE_ELSEWHERE = "We can't invite that email address. Ask them for another one.";
export const INVITE_SETTING_UP = "They're setting up their account right now. Try again in a few minutes.";
export const INVITE_DECLINED = "A church admin declined that email. Ask a church admin about it.";
export const INVITE_IN_USE = "Someone in this church already uses that email, or has an invite waiting at it.";
export const INVITE_NOT_SENT = "We couldn't send the email right now. Try again in a few minutes.";
