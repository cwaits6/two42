import { singleEmoji } from "@/shared/announcementResponses";

/** One emoji the picker offers. */
export type PickerEmoji = {
  emoji: string;
  /** Its name, read by VoiceOver and matched by search. */
  name: string;
  /** Name and keywords, lower case. */
  search: string;
};

export type EmojiCategory = {
  key: string;
  name: string;
  /** An emoji that stands for the category on its button. */
  icon: string;
  emoji: PickerEmoji[];
};

/** The fields of an emojibase entry the picker reads. */
export type EmojiEntry = {
  emoji: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
  version: number;
};

export type EmojiGroupMessage = { key: string; message: string; order: number };

const ICONS: Record<string, string> = {
  "smileys-emotion": "😀",
  "people-body": "👋",
  "animals-nature": "🐻",
  "food-drink": "🍔",
  "travel-places": "🚗",
  activities: "⚽",
  objects: "💡",
  symbols: "🔣",
  flags: "🏁",
};

// The newest Emoji version each OS release draws, newest first, as
// [major, minor, Emoji version]. A phone older than every row gets the last
// one, so the list never shows an empty box.
type Release = readonly [major: number, minor: number, emoji: number];
const IOS: readonly Release[] = [
  [26, 4, 17],
  [18, 4, 16],
  [17, 4, 15.1],
  [16, 4, 15],
  [15, 4, 14],
  [14, 5, 13.1],
  [0, 0, 13],
];
// By API level. The system font can be newer than this; it is never older.
const ANDROID: readonly Release[] = [
  [36, 0, 16],
  [35, 0, 15.1],
  [34, 0, 15],
  [33, 0, 14],
  [31, 0, 13.1],
  [0, 0, 13],
];

/** The newest Emoji version the running OS can draw. `version` is `Platform.Version`. */
export function newestEmojiVersion(os: string, version: string | number): number {
  const table = os === "ios" ? IOS : os === "android" ? ANDROID : null;
  const [major, minor = 0] = String(version).split(".").map(Number);
  if (!table || !Number.isFinite(major) || !Number.isFinite(minor)) return 13;
  const row = table.find(([atMajor, atMinor]) => major > atMajor || (major === atMajor && minor >= atMinor));
  return (row ?? table[table.length - 1])[2];
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The picker's categories, in the standard order, holding every emoji the phone
 * can draw and a reaction can store.
 */
export function buildEmojiCategories(
  entries: readonly EmojiEntry[],
  groups: readonly EmojiGroupMessage[],
  newest: number,
): EmojiCategory[] {
  const categories = new Map<number, EmojiCategory>();
  for (const group of [...groups].sort((a, b) => a.order - b.order)) {
    const icon = ICONS[group.key];
    // Skin tones and hair alone are parts of an emoji, not reactions; they have no icon here.
    if (icon) categories.set(group.order, { key: group.key, name: capitalised(group.message), icon, emoji: [] });
  }
  for (const entry of [...entries].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    const category = entry.group === undefined ? undefined : categories.get(entry.group);
    if (!category || entry.version > newest || singleEmoji(entry.emoji) !== entry.emoji) continue;
    category.emoji.push({
      emoji: entry.emoji,
      name: entry.label,
      search: [entry.label, ...(entry.tags ?? [])].join(" ").toLowerCase(),
    });
  }
  return [...categories.values()].filter((category) => category.emoji.length > 0);
}

/** Every emoji whose name or keywords hold each word typed, names that match first. */
export function searchEmoji(categories: readonly EmojiCategory[], query: string): PickerEmoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found = categories.flatMap((c) => c.emoji).filter((e) => words.every((word) => e.search.includes(word)));
  const named = (e: PickerEmoji) => words.every((word) => e.name.toLowerCase().includes(word));
  return [...found.filter(named), ...found.filter((e) => !named(e))];
}
