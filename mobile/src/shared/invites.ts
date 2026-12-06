// Copied from lib/groups/invites.ts in the web app; keep the two in step.
// Holds only the copy the invite and join screens show.

/**
 * One title for every dead link on both invite pages, whatever the cause, so
 * a page never says which — including whether the link belongs to another
 * church. Each page names who to ask for a new one.
 */
export const INVITE_INVALID_TITLE = "This link isn't valid anymore";
export const INVITE_INVALID_HELP = "Ask a leader of the group for a new one.";
export const INVITE_INVALID_TEXT = `${INVITE_INVALID_TITLE}. ${INVITE_INVALID_HELP}`;

/** Household invites and signup links come from a church admin. */
export const CHURCH_ADMIN_INVALID_HELP = "Ask a church admin for a new one.";
export const HOUSEHOLD_INVITE_INVALID_TEXT = `${INVITE_INVALID_TITLE}. ${CHURCH_ADMIN_INVALID_HELP}`;

export const INVITE_OTHER_ACCOUNT_TEXT = "This invite link is for a different account.";

export const JOIN_WINDOW_MINUTES = 10;
export const JOIN_TRIES_TEXT = `This link has been tried too many times from your network. Wait ${JOIN_WINDOW_MINUTES} minutes, then try again.`;

const JOIN_ERROR_MESSAGES: Record<string, string> = {
  GI001: INVITE_INVALID_TEXT,
  GI006: INVITE_OTHER_ACCOUNT_TEXT,
};

/** Member-facing copy for a group_invite_join() error code. */
export function inviteJoinErrorMessage(code: string | undefined): string {
  return (code && JOIN_ERROR_MESSAGES[code]) || "Couldn't join the group. Try again.";
}
