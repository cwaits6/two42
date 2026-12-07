// The web derives this list from the database's group_permission enum, which the app has no
// generated types for; groupPermissions.test.ts fails when the enum and this list part ways.
export const GROUP_PERMISSIONS = ["members", "calendar", "announcements", "lessons", "teams", "supper_club", "prayer", "giving"] as const;

export type GroupPermission = (typeof GROUP_PERMISSIONS)[number];

export function isGroupPermission(value: unknown): value is GroupPermission {
  return (GROUP_PERMISSIONS as readonly unknown[]).includes(value);
}
