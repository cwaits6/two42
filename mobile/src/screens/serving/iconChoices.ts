import type { SFSymbol } from "expo-symbols";

import { prettyName } from "@/shared/iconNames";

/**
 * The web icon picker's suggestions, in its order, each drawn with the closest
 * SF Symbol. The team keeps the web's icon name, so the web shows the same icon;
 * searching every icon stays on the web.
 */
export const ICON_CHOICES: { name: string; symbol: SFSymbol }[] = [
  { name: "users", symbol: "person.2" },
  { name: "heart", symbol: "heart" },
  { name: "hand-helping", symbol: "hand.raised" },
  { name: "cross", symbol: "cross" },
  { name: "church", symbol: "building.columns" },
  { name: "book-open", symbol: "book" },
  { name: "music", symbol: "music.note" },
  { name: "star", symbol: "star" },
  { name: "baby", symbol: "figure.and.child.holdinghands" },
  { name: "shield", symbol: "shield" },
  { name: "bell", symbol: "bell" },
  { name: "flag", symbol: "flag" },
  { name: "handshake", symbol: "hands.clap" },
  { name: "coffee", symbol: "cup.and.saucer" },
  { name: "utensils", symbol: "fork.knife" },
  { name: "gift", symbol: "gift" },
  { name: "sun", symbol: "sun.max" },
  { name: "phone", symbol: "phone" },
  { name: "calendar", symbol: "calendar" },
  { name: "house", symbol: "house" },
  { name: "car", symbol: "car" },
  { name: "graduation-cap", symbol: "graduationcap" },
  { name: "sprout", symbol: "leaf" },
  { name: "globe", symbol: "globe" },
];

/** The icon's name as the web's picker shows it, and its symbol when the app has one. */
export function iconChoice(name: string | null): { label: string; symbol: SFSymbol | null } {
  if (!name) return { label: "Choose an icon", symbol: null };
  return { label: prettyName(name), symbol: ICON_CHOICES.find((c) => c.name === name)?.symbol ?? null };
}
