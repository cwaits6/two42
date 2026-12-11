import type { IconName } from "@/ui/Icon";

import type { GroupMembership } from "@/data/types";

/** Who opens a section: holders of a permission, or leaders only. */
type Needs = "leader" | "members" | "teams";

export type SettingsSection = {
  /** The web page's path under the group's prefix. */
  href: string;
  label: string;
  icon: IconName;
  needs: Needs;
  /** The app's own page under the Group tab; a section without one opens the web. */
  app: string | null;
};

/** Group settings' sections in the web's order, each behind the web's rule. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
  { href: "/settings/details", label: "Details", icon: "document", needs: "leader", app: "details" },
  { href: "/settings/requests", label: "Requests", icon: "inbox", needs: "members", app: "requests" },
  { href: "/settings/privacy", label: "Privacy and joining", icon: "lock", needs: "leader", app: "privacy" },
  { href: "/settings/invites", label: "Invite links", icon: "link", needs: "members", app: "invites" },
  { href: "/settings/teams", label: "Teams", icon: "peopleThree", needs: "teams", app: "teams" },
  { href: "/settings/labels", label: "Labels", icon: "tag", needs: "members", app: "labels" },
  { href: "/settings/permissions", label: "Permissions", icon: "key", needs: "leader", app: "permissions" },
];

export function opensSection(group: Pick<GroupMembership, "isLeader" | "permissions">, needs: Needs): boolean {
  return needs === "leader" ? group.isLeader : group.isLeader || group.permissions.includes(needs);
}

/** The sections this viewer opens, in order. */
export function settingsSections(group: Pick<GroupMembership, "isLeader" | "permissions">): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => opensSection(group, section.needs));
}
