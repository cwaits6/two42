// Copied from lib/members/inviteLimits.ts in the web app; keep the two in step.
/** Most addresses one Import members request may carry. */
export const MAX_BULK_INVITES = 100;

export const BULK_INVITE_TOO_MANY = `Choose ${MAX_BULK_INVITES} people or fewer at a time. No invites were sent.`;
