import type { IconName } from "@/ui/Icon";

/**
 * Church admin's pages, in the web's menu order. A section the app has its own page for names its
 * route; the rest open the web's page. Adding a page is one entry here and one route file.
 */
export type AdminSection = { key: string; label: string; icon: IconName } & ({ route: string } | { web: string });

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: "members", label: "Members", icon: "people", route: "/profile/admin/members" },
  { key: "households", label: "Households", icon: "home", route: "/profile/admin/households" },
  { key: "groups", label: "Groups", icon: "peopleThree", route: "/profile/admin/groups" },
  { key: "requests", label: "Requests", icon: "inbox", route: "/profile/admin/requests" },
  { key: "usage", label: "Usage", icon: "chart", route: "/profile/admin/usage" },
  { key: "settings", label: "Church settings", icon: "settings", route: "/profile/admin/settings" },
];

export const REQUESTS_ROUTE = "/profile/admin/requests";

/** The Requests row's detail: how many are waiting, and nothing when none are or the count is unknown. */
export function waitingDetail(waiting: number | null): string | null {
  return waiting ? `${waiting} waiting` : null;
}
