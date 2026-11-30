import type { ComponentType } from "react";
import { FileText, Inbox, KeyRound, Link2, Lock, Tag, UsersRound } from "lucide-react";
import { can, isGroupLeader, type GroupPermission } from "@/lib/groups/permissions";
import { groupPath, type ActiveGroup } from "@/lib/groups/active";

export interface GroupSettingsNavItem {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

/** Who opens a section: holders of a permission, or leaders only. */
export type GroupSettingsNeeds = GroupPermission | "leader";

interface GroupSettingsSection extends GroupSettingsNavItem {
  needs: GroupSettingsNeeds;
}

export const GROUP_REQUESTS_SECTION = "/settings/requests";

/**
 * Group settings' sections, in their order. Paths are under the group's
 * prefix. Each page's guard reads its `needs` here, so the menu and the page
 * can't disagree.
 */
export const GROUP_SETTINGS_SECTIONS = [
  { href: "/settings/details", label: "Details", icon: FileText, needs: "leader" },
  { href: GROUP_REQUESTS_SECTION, label: "Requests", icon: Inbox, needs: "members" },
  { href: "/settings/privacy", label: "Privacy and joining", icon: Lock, needs: "leader" },
  { href: "/settings/invites", label: "Invite links", icon: Link2, needs: "members" },
  { href: "/settings/teams", label: "Teams", icon: UsersRound, needs: "teams" },
  { href: "/settings/labels", label: "Labels", icon: Tag, needs: "members" },
  { href: "/settings/permissions", label: "Permissions", icon: KeyRound, needs: "leader" },
] as const satisfies readonly GroupSettingsSection[];

export type GroupSettingsSectionHref = (typeof GROUP_SETTINGS_SECTIONS)[number]["href"];

/** Whether this viewer opens the section at `href`. */
export function opensGroupSettingsSection(
  group: Pick<ActiveGroup, "role" | "permissions">,
  href: GroupSettingsSectionHref,
): boolean {
  const section = GROUP_SETTINGS_SECTIONS.find((s) => s.href === href);
  return section !== undefined && opensGroupSettings(group, section.needs);
}

type Viewer = Pick<ActiveGroup, "id" | "role" | "permissions">;

export function opensGroupSettings(group: Pick<ActiveGroup, "role" | "permissions">, needs: GroupSettingsNeeds): boolean {
  return needs === "leader" ? isGroupLeader(group) : can(group, needs);
}

/** The sections this viewer opens, in order, under the group's prefix. */
export function groupSettingsNavItems(group: Viewer): GroupSettingsNavItem[] {
  return GROUP_SETTINGS_SECTIONS.filter((item) => opensGroupSettings(group, item.needs)).map(
    ({ href, label, icon }) => ({ href: groupPath(group.id, href), label, icon })
  );
}

/** Where Group settings opens for this viewer, or null when they open none of it. */
export function firstGroupSettingsSection(group: Viewer): string | null {
  return groupSettingsNavItems(group)[0]?.href ?? null;
}
