// Copied from app/g/[groupId]/settings/teams/DeleteTeamDialog.tsx in the web app; keep the two in step.

export function membersText(n: number): string {
  if (n === 0) return "No one is on this team yet.";
  return `${n} member${n === 1 ? "" : "s"} will be taken off this team.`;
}
