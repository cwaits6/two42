/** The columns that say whether an access request still leads anywhere. */
export interface SetupRequest {
  status: string;
  signup_token: string | null;
  token_expires_at: string | null;
}

/**
 * An approved request whose setup link ran out unused. Setting up an account
 * clears the token, so a request without one isn't expired: it was used.
 */
export function isExpiredUnusedLink(request: SetupRequest, now: Date): boolean {
  return (
    request.status === "approved" &&
    request.signup_token !== null &&
    request.token_expires_at !== null &&
    new Date(request.token_expires_at).getTime() < now.getTime()
  );
}

/**
 * Whether an open invite to an adult a church admin invited can no longer be
 * used, so the household may send another. An invite nobody has asked for access from yet is still good.
 */
export function isSpentInvite(requests: SetupRequest[], now: Date): boolean {
  const open = requests.filter((r) => r.status !== "denied");
  return open.length > 0 && open.every((r) => isExpiredUnusedLink(r, now));
}
