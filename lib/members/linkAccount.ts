/** Copy and limits shared by the link confirmation page and its route. Client-safe. */
export const LINK_INVALID_HELP =
  "If the email was sent to you, sign in with the account it was sent to. Otherwise ask a leader of the group for a new link.";
export const LINK_ATTEMPTS = 5;
export const LINK_WINDOW_MINUTES = 10;
export const LINK_TRIES_TEXT = `This link has been tried too many times from your network. Wait ${LINK_WINDOW_MINUTES} minutes, then try again.`;
export const LINK_INVALID_TEXT = "This link isn't valid anymore.";

export type LinkAnswer = "confirm" | "decline";

/** What POST /api/account/link-member answers. */
export interface LinkMemberResponse {
  /** Where to go once the member is linked. */
  redirect?: string;
  declined?: boolean;
  error?: string;
}
