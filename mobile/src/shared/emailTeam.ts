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
