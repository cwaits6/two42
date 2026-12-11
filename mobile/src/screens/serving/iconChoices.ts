import { prettyName } from "@/shared/iconNames";
import type { IconName } from "@/ui/Icon";

/**
 * The web icon picker's suggestions, in its order, each drawn with the closest
 * app icon. The team keeps the web's icon name, so the web shows the same icon;
 * searching every icon stays on the web.
 */
export const ICON_CHOICES: { name: string; icon: IconName }[] = [
  { name: "users", icon: "people" },
  { name: "heart", icon: "heart" },
  { name: "hand-helping", icon: "handRaised" },
  { name: "cross", icon: "cross" },
  { name: "church", icon: "church" },
  { name: "book-open", icon: "book" },
  { name: "music", icon: "music" },
  { name: "star", icon: "star" },
  { name: "baby", icon: "child" },
  { name: "shield", icon: "shield" },
  { name: "bell", icon: "bell" },
  { name: "flag", icon: "flag" },
  { name: "handshake", icon: "handshake" },
  { name: "coffee", icon: "coffee" },
  { name: "utensils", icon: "dining" },
  { name: "gift", icon: "gift" },
  { name: "sun", icon: "sun" },
  { name: "phone", icon: "phone" },
  { name: "calendar", icon: "calendar" },
  { name: "house", icon: "home" },
  { name: "car", icon: "car" },
  { name: "graduation-cap", icon: "graduation" },
  { name: "sprout", icon: "sprout" },
  { name: "globe", icon: "globe" },
];

/** The icon's name as the web's picker shows it, and its icon when the app has one. */
export function iconChoice(name: string | null): { label: string; icon: IconName | null } {
  if (!name) return { label: "Choose an icon", icon: null };
  return { label: prettyName(name), icon: ICON_CHOICES.find((c) => c.name === name)?.icon ?? null };
}
