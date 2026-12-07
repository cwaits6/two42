import type { GroupMembership } from "@/data/types";

/** Whoever holds the group's Manage announcements permission; a leader holds every permission. */
export function managesAnnouncements(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("announcements");
}
