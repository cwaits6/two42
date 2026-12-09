import type { SFSymbol } from "expo-symbols";

/**
 * Church admin's pages, in the web's menu order. A section the app has its own page for names its
 * route; the rest open the web's page. Adding a page is one entry here and one route file.
 */
export type AdminSection = { key: string; label: string; icon: SFSymbol } & ({ route: string } | { web: string });

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: "members", label: "Members", icon: "person.2", route: "/profile/admin/members" },
  { key: "households", label: "Households", icon: "house", route: "/profile/admin/households" },
  { key: "groups", label: "Groups", icon: "person.3", route: "/profile/admin/groups" },
  { key: "requests", label: "Requests", icon: "tray", route: "/profile/admin/requests" },
  { key: "usage", label: "Usage", icon: "chart.bar", route: "/profile/admin/usage" },
  { key: "settings", label: "Church settings", icon: "gearshape", route: "/profile/admin/settings" },
];

export const REQUESTS_ROUTE = "/profile/admin/requests";

/** The Requests row's detail: how many are waiting, and nothing when none are or the count is unknown. */
export function waitingDetail(waiting: number | null): string | null {
  return waiting ? `${waiting} waiting` : null;
}
