/** Most addresses one Import members request may carry. */
export const MAX_BULK_INVITES = 100;

export const BULK_INVITE_TOO_MANY = `Choose ${MAX_BULK_INVITES} people or fewer at a time. No invites were sent.`;
// A refused reservation means the batch is larger than what is left of the
// daily limit, the limit is used up, or the check itself failed; the copy
// has to hold for all three.
export const BULK_INVITE_NOT_SENT =
  "Your church can't send this many emails right now, so no invites were sent. Choose fewer people, or try again later.";
export const INVITE_NOT_SENT =
  "The invite wasn't sent. Your church may have reached its daily email limit. Try again later.";
