// Copied from lib/groups/active.ts in the web app; keep the two in step.
export const GROUP_PREFIX = "/g";

export function groupPath(groupId: string, path: string): string {
  const rest = path.startsWith("/") ? path : `/${path}`;
  return `${GROUP_PREFIX}/${groupId}${rest}`;
}
