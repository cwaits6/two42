// Copied from app/g/[groupId]/settings/teams/TeamsManager.tsx in the web app; keep the two in step.

export function memberCountText(n: number): string {
  return `${n} member${n === 1 ? "" : "s"}`;
}
