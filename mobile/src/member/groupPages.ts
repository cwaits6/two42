import type { GroupMembership } from "@/data/types";
import type { IconName } from "@/ui/Icon";

/** Prayer draws the Group tab's own praying-hands image rather than a symbol. */
export type GroupPageIcon = IconName | "prayer";

export type GroupPage = { key: string; label: string; icon: GroupPageIcon; href: string };

export type GroupPageSection = { title: string | null; pages: GroupPage[] };

/**
 * The pages of a group, in the Group tab's order and by its rules: Serving and
 * Supper club only when the group offers them to the viewer, Group settings
 * only for those who open it. The Android drawer lists them; the Group tab
 * draws the same rows itself, so a change to one is a change to both.
 */
export function groupPages(
  group: Pick<GroupMembership, "groupId" | "isLeader" | "permissions">,
  areas: { serving: boolean; supperClub: boolean },
): GroupPageSection[] {
  const base = `/g/${group.groupId}`;
  const pages: GroupPage[] = [
    { key: "prayer", label: "Prayer", icon: "prayer", href: `${base}/group/prayer` },
    { key: "announcements", label: "Announcements", icon: "megaphone", href: `${base}/announcements` },
    { key: "lessons", label: "Lessons", icon: "book", href: `${base}/group/lessons` },
    ...(areas.serving ? [{ key: "serving", label: "Serving", icon: "handRaised" as const, href: `${base}/group/serving` }] : []),
    ...(areas.supperClub ? [{ key: "supper-club", label: "Supper club", icon: "dining" as const, href: `${base}/group/supper-club` }] : []),
    { key: "give", label: "Give", icon: "gift", href: `${base}/group/give` },
    { key: "about", label: "About", icon: "info", href: `${base}/group/about` },
  ];
  const sections: GroupPageSection[] = [{ title: null, pages }];
  // The web's rule for Group settings: leaders, or the Members or Teams permission.
  if (group.isLeader || group.permissions.includes("members") || group.permissions.includes("teams")) {
    sections.push({
      title: "Leader",
      pages: [{ key: "settings", label: "Group settings", icon: "settings", href: `${base}/group/settings` }],
    });
  }
  return sections;
}

/** The page the path is on or under, so a page opened from it keeps it marked. */
export function currentPage(sections: GroupPageSection[], pathname: string): string | null {
  for (const section of sections) {
    for (const page of section.pages) {
      if (pathname === page.href || pathname.startsWith(`${page.href}/`)) return page.key;
    }
  }
  return null;
}
