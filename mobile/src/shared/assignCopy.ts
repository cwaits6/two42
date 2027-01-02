// Copied from lib/serving/assignCopy.ts in the web app; keep the two in step.
/** What the assignments route's statuses mean when a leader fills or changes a date. */
export const ASSIGN_TAKEN_COPY = { 409: "Someone is already on that date." };
export const ASSIGN_CHANGE_COPY = {
  403: "Couldn't change who's serving. They signed up themselves, or are no longer on the team.",
};
