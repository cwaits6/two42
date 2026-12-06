import type { GroupMembership } from "@/data/types";

/** Whoever holds the group's Manage calendar permission; a leader holds every permission. */
export function canManageCalendar(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("calendar");
}
