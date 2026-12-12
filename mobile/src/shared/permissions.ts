// Copied from lib/groups/permissions.ts in the web app; keep the two in step.
import type { GroupPermission } from "@/data/groupPermissions";

export const PERMISSION_COPY: Record<GroupPermission, { name: string; label: string; description: string }> = {
  members: {
    name: "Members",
    label: "Manage members",
    description: "Add and remove members, answer requests to join, make invite links, and create and assign directory labels.",
  },
  calendar: {
    name: "Calendar",
    label: "Manage calendar",
    description: "Add, edit and delete events and calendars.",
  },
  announcements: {
    name: "Announcements",
    label: "Manage announcements",
    description: "Write, publish and delete announcements, and delete any comment on them.",
  },
  lessons: {
    name: "Lessons",
    label: "Manage lessons",
    description: "Add, edit and delete lessons and series.",
  },
  teams: {
    name: "Teams",
    label: "Manage teams",
    description: "Add teams, choose team leads and manage serving.",
  },
  supper_club: {
    name: "Supper club",
    label: "Manage Supper club",
    description: "Run Supper club for the group.",
  },
  prayer: {
    name: "Prayer",
    label: "Moderate prayer",
    description: "Delete whole-group prayer requests and comments.",
  },
  giving: {
    name: "Giving",
    label: "Manage giving",
    description: "Add, edit, retire and delete any of the group's giving funds and their payment methods.",
  },
};
