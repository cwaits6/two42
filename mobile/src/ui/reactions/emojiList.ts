import { singleEmoji } from "@/shared/announcementResponses";

/** One emoji the picker offers. */
export type PickerEmoji = {
  emoji: string;
  /** Its name, read by VoiceOver and matched by search. */
  name: string;
  /** Name and keywords, lower case. */
  search: string;
  /** The emoji in each skin tone it comes in, by tone; only the tones the phone can draw. */
  skins?: Partial<Record<Tone, { emoji: string; name: string }>>;
};

/** A skin tone the picker can apply: 0 is the default yellow, 1 to 5 light to dark. */
export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;
type Tone = Exclude<SkinTone, 0>;

/** Each choice of skin tone with its name, for VoiceOver, and a hand drawn in it. */
export const SKIN_TONES: readonly { tone: SkinTone; name: string; swatch: string }[] = [
  { tone: 0, name: "Default skin tone", swatch: "✋" },
  { tone: 1, name: "Light skin tone", swatch: "✋🏻" },
  { tone: 2, name: "Medium-light skin tone", swatch: "✋🏼" },
  { tone: 3, name: "Medium skin tone", swatch: "✋🏽" },
  { tone: 4, name: "Medium-dark skin tone", swatch: "✋🏾" },
  { tone: 5, name: "Dark skin tone", swatch: "✋🏿" },
];

/** The stored skin tone, or the default when it is missing or not one this app writes. */
export function parseSkinTone(raw: string | null | undefined): SkinTone {
  return raw === "1" || raw === "2" || raw === "3" || raw === "4" || raw === "5" ? (Number(raw) as SkinTone) : 0;
}

/** The emoji in the chosen tone, or as it is when it has no variant in that tone. */
export function inTone(emoji: PickerEmoji, tone: SkinTone): PickerEmoji {
  const skin = tone === 0 ? undefined : emoji.skins?.[tone];
  return skin ? { ...emoji, emoji: skin.emoji, name: skin.name } : emoji;
}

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
  /** Two tones mixed in one emoji, as some couples are, is an array; the picker offers one tone at a time. */
  skins?: readonly { emoji: string; label: string; version: number; tone?: number | readonly number[] }[];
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
  [30, 0, 13],
  [29, 0, 12],
  [28, 0, 11],
  [26, 0, 5],
  [25, 0, 4],
  [0, 0, 3],
];

/** The newest Emoji version the running OS can draw. `version` is `Platform.Version`. */
export function newestEmojiVersion(os: string, version: string | number): number {
  const table = os === "ios" ? IOS : os === "android" ? ANDROID : null;
  const [major, minor = 0] = String(version).split(".").map(Number);
  if (!table || !Number.isFinite(major) || !Number.isFinite(minor)) return 13;
  const row = table.find(([atMajor, atMinor]) => major > atMajor || (major === atMajor && minor >= atMinor));
  return (row ?? table[table.length - 1])[2];
}

// The phone can draw it, and a reaction can store it as one emoji.
const offerable = (e: { emoji: string; version: number }, newest: number) =>
  e.version <= newest && singleEmoji(e.emoji) === e.emoji;

const isTone = (tone: unknown): tone is Tone => tone === 1 || tone === 2 || tone === 3 || tone === 4 || tone === 5;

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
    if (!category || !offerable(entry, newest)) continue;
    const skins: NonNullable<PickerEmoji["skins"]> = {};
    for (const skin of entry.skins ?? []) {
      if (isTone(skin.tone) && offerable(skin, newest)) skins[skin.tone] = { emoji: skin.emoji, name: skin.label };
    }
    category.emoji.push({
      emoji: entry.emoji,
      name: entry.label,
      search: [entry.label, ...(entry.tags ?? [])].join(" ").toLowerCase(),
      ...(Object.keys(skins).length > 0 ? { skins } : {}),
    });
  }
  return [...categories.values()].filter((category) => category.emoji.length > 0);
}

/**
 * Every emoji whose name or keywords hold each word typed, names that match first.
 * Matches the emoji's own name, so a search finds it whatever tone is chosen.
 */
export function searchEmoji(categories: readonly EmojiCategory[], query: string): PickerEmoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found = categories.flatMap((c) => c.emoji).filter((e) => words.every((word) => e.search.includes(word)));
  const named = (e: PickerEmoji) => words.every((word) => e.name.toLowerCase().includes(word));
  return [...found.filter(named), ...found.filter((e) => !named(e))];
}
