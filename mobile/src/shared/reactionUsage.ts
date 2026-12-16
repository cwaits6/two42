// Copied from lib/reactions/mostUsed.ts in the web app; keep the two in step.
/** The reaction row before a person has used any emoji, in the order shown. */
export const DEFAULT_REACTIONS = ["❤️", "👍", "😂", "🙏", "😮", "😢"] as const;

/** How many emoji the row offers before the ones in use and the picker. */
export const ROW_SIZE = DEFAULT_REACTIONS.length;

// Bounds the stored value: the phone's key/value store holds small values only.
const KEPT = 24;
// Longer than any one emoji; a stored string past it was not written here.
const EMOJI_MAX_LENGTH = 64;

/** One emoji a person has reacted with: the emoji, how many times, and when last (ms). */
export type ReactionUse = readonly [emoji: string, count: number, lastUsed: number];

/** A person's most-used emoji on this device, most used first. */
export type ReactionUsage = readonly ReactionUse[];

/** An emoji in use on one item, as the row shows it. */
export interface ReactionInUse {
  emoji: string;
  count: number;
  /** Whether the viewer is one of them. */
  mine: boolean;
  /** Who reacted, oldest first, the viewer as "You". */
  names: string[];
}

/** Where one person's usage is kept on the device, so two people sharing it don't mix. */
export const usageKey = (personId: string): string => `two42.reactions.${personId}`;

const isUse = (entry: unknown): entry is ReactionUse =>
  Array.isArray(entry) &&
  entry.length === 3 &&
  typeof entry[0] === "string" &&
  entry[0].length > 0 &&
  entry[0].length <= EMOJI_MAX_LENGTH &&
  Number.isInteger(entry[1]) &&
  entry[1] > 0 &&
  Number.isFinite(entry[2]);

// Most used first; of two used equally, the one used most recently.
const byUse = (a: ReactionUse, b: ReactionUse) => b[1] - a[1] || b[2] - a[2];

/** The stored usage, or none when it is missing or is not what `serializeUsage` writes. */
export function parseUsage(raw: string | null | undefined): ReactionUsage {
  if (!raw) return [];
  try {
    const stored: unknown = JSON.parse(raw);
    if (!Array.isArray(stored) || !stored.every(isUse)) return [];
    if (new Set(stored.map((use) => use[0])).size !== stored.length) return [];
    return [...stored].sort(byUse).slice(0, KEPT);
  } catch {
    return [];
  }
}

export const serializeUsage = (usage: ReactionUsage): string => JSON.stringify(usage);

/** The usage after one more reaction with `emoji` at `now` (ms). */
export function recordUse(usage: ReactionUsage, emoji: string, now: number): ReactionUsage {
  const before = usage.find((use) => use[0] === emoji);
  const used: ReactionUse = [emoji, (before?.[1] ?? 0) + 1, now];
  // The one just used always stays, or a new emoji could never be counted twice once every place is taken.
  const others = usage.filter((use) => use !== before).sort(byUse).slice(0, KEPT - 1);
  return [...others, used].sort(byUse);
}

/** The row's emoji: the person's most used, then the defaults they haven't displaced. */
export function reactionRow(usage: ReactionUsage): string[] {
  const learned = [...usage].sort(byUse).map((use) => use[0]);
  return [...new Set([...learned, ...DEFAULT_REACTIONS])].slice(0, ROW_SIZE);
}

/** The row's emoji, then every other emoji in use, each with its tally if it has one. */
export function rowChoices<T extends { emoji: string }>(
  row: readonly string[],
  inUse: readonly T[],
): { emoji: string; tally: T | null }[] {
  return [
    ...row.map((emoji) => ({ emoji, tally: inUse.find((t) => t.emoji === emoji) ?? null })),
    ...inUse.filter((t) => !row.includes(t.emoji)).map((tally) => ({ emoji: tally.emoji, tally })),
  ];
}

/** "3 reactions", or nothing when there are none. */
export function reactionTotalLabel(inUse: readonly { count: number }[]): string {
  const total = inUse.reduce((sum, t) => sum + t.count, 0);
  if (total === 0) return "";
  return total === 1 ? "1 reaction" : `${total} reactions`;
}
