// Copied from components/serving/EmailTeamButton.tsx in the web app; keep the two in step.

/**
 * The dialog's wording for a reach; it names a number only when it has one.
 * `nobody` is a counted zero, never a count that could not be read.
 */
export function emailReachCopy(emailReach: number | null): { everyone: string; send: string; nobody: boolean } {
  if (emailReach === null) return { everyone: "Everyone on the team", send: "Send", nobody: false };
  const members = `${emailReach} member${emailReach !== 1 ? "s" : ""}`;
  return { everyone: `Everyone on the team (${members})`, send: `Send to ${members}`, nobody: emailReach === 0 };
}

/**
 * The toast once the email is out; `queued` are the ones that wait for the
 * daily email limit to reset, `unsent` the ones that could not be kept for it.
 */
export function emailSentCopy(sent: number, queued = 0, unsent = 0): string {
  let text = `Email sent to ${sent} team member${sent !== 1 ? "s" : ""}.`;
  if (queued > 0) text += ` ${queued} more go out when the daily email limit resets.`;
  if (unsent > 0) text += ` ${unsent} didn't get it. Let them know the open dates.`;
  return text;
}
