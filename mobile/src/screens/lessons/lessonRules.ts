import type { GroupMembership } from "@/data/types";

/** Whoever holds the group's Manage lessons permission; a leader holds every permission. */
export function managesLessons(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("lessons");
}

/** The web's rule for Edit on a lesson: whoever manages lessons, and the lesson's creator. */
export function canEditLesson(
  group: Pick<GroupMembership, "isLeader" | "permissions">,
  viewerId: string,
  lesson: { created_by: string | null },
): boolean {
  return managesLessons(group) || lesson.created_by === viewerId;
}
