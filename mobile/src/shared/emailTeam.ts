// Copied from components/serving/EmailTeamButton.tsx in the web app; keep the two in step.

export const ASK_TEAM = "Ask the team";

export const ASK_NOTE_HELP = "The whole note shows on the team's page until these dates pass or you send a newer one.";

export const ASK_UNCONFIRMED = "We couldn't confirm that anyone got it. Let them know the open dates.";

/**
 * The dialog's wording for a reach; it names a number only when it has one.
 * `nobody` is a counted zero, never a count that could not be read.
 */
export function emailReachCopy(emailReach: number | null): { intro: string; send: string; nobody: boolean } {
  const rest = "will get the open dates below, on their phone or by email.";
  if (emailReach === null) return { intro: `Everyone on the team ${rest}`, send: "Send", nobody: false };
  const members = `${emailReach} member${emailReach !== 1 ? "s" : ""}`;
  return { intro: `Everyone on the team (${members}) ${rest}`, send: `Send to ${members}`, nobody: emailReach === 0 };
}

/**
 * The toast once the open dates are out. `sent` counts the people told by a
 * push or by an email, `queued` the ones whose email waits for the daily
 * limit to reset, `unsent` the ones who were not told. `unconfirmed` is a send
 * that told nobody for sure, where a push may have reached someone.
 */
export function emailSentCopy(sent: number, queued = 0, unsent = 0, unconfirmed = false): string {
  if (unconfirmed) return ASK_UNCONFIRMED;
  let text = `Sent to ${sent} team member${sent !== 1 ? "s" : ""}.`;
  if (queued > 0) text += ` ${queued} more go out when the daily email limit resets.`;
  if (unsent > 0) text += ` ${unsent} didn't get it. Let them know the open dates.`;
  return text;
}
