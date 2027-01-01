import type { IconName } from "@/ui/Icon";

/** Church admin's pages, in the web's menu order. Adding a page is one entry here and one route file. */
export type AdminSection = { key: string; label: string; icon: IconName; route: string };

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: "members", label: "Members", icon: "people", route: "/profile/admin/members" },
  { key: "households", label: "Households", icon: "home", route: "/profile/admin/households" },
  { key: "groups", label: "Groups", icon: "peopleThree", route: "/profile/admin/groups" },
  { key: "requests", label: "Requests", icon: "inbox", route: "/profile/admin/requests" },
  { key: "reports", label: "Reports", icon: "flag", route: "/profile/admin/reports" },
  { key: "usage", label: "Usage", icon: "chart", route: "/profile/admin/usage" },
  { key: "settings", label: "Church settings", icon: "settings", route: "/profile/admin/settings" },
];

export const REQUESTS_ROUTE = "/profile/admin/requests";

/** The Requests row's count: how many are waiting, and nothing when none are or the count is unknown. */
export function waitingDetail(waiting: number | null): string | null {
  return waiting ? `${waiting} waiting` : null;
}
