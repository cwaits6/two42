// Copied from lib/announcementResponses.ts in the web app; keep the two in step.
/** The most a comment on an announcement holds, counted in code points as the database counts them. */
export const ANNOUNCEMENT_COMMENT_MAX = 500;

/** The reactions offered without opening the picker, in the order shown. */
export const QUICK_REACTIONS = ["👍", "❤️", "🙏", "🎉", "😂"] as const;

// Written as code point ranges, not Unicode property escapes: the phone app's
// JavaScript engine does not support every property the web's does. Regional
// indicators and skin tones are left out: alone, neither is an emoji.
const PICTOGRAPH =
  "[\\u00A9\\u00AE\\u203C\\u2049\\u2122\\u2139\\u2194-\\u21AA\\u231A-\\u23FF\\u24C2\\u25AA-\\u27BF\\u2934\\u2935\\u2B05-\\u2B55\\u3030\\u303D\\u3297\\u3299\\u{1F000}-\\u{1F1E5}\\u{1F200}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}]";
const SKIN_TONE = "[\\u{1F3FB}-\\u{1F3FF}]";
const ONE_EMOJI = new RegExp(
  "^(?:" +
    // A flag: two regional indicators.
    "[\\u{1F1E6}-\\u{1F1FF}]{2}" +
    // A keycap.
    "|[#*0-9]\\uFE0F?\\u20E3" +
    // A pictograph, its variation or skin tone or subdivision tags, and any joined to it.
    `|${PICTOGRAPH}(?:\\uFE0F|${SKIN_TONE}|[\\u{E0020}-\\u{E007F}])*` +
    `(?:\\u200D${PICTOGRAPH}(?:\\uFE0F|${SKIN_TONE})*)*` +
    ")$",
  "u",
);

/** The text if it is exactly one emoji the database will hold, otherwise null. */
export function singleEmoji(text: string): string | null {
  const emoji = text.trim();
  if (!ONE_EMOJI.test(emoji)) return null;
  // The database's cap: 16 characters and 64 bytes.
  const points = [...emoji].map((c) => c.codePointAt(0) ?? 0);
  const bytes = points.reduce((sum, c) => sum + (c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4), 0);
  return points.length > 16 || bytes > 64 ? null : emoji;
}

export interface ReactionRow {
  announcement_id: string;
  profile_id: string;
  emoji: string;
}

export interface ReactionTally {
  emoji: string;
  count: number;
  /** Whether the viewer is one of them. */
  mine: boolean;
  /** Who reacted, oldest first, the viewer as "You". */
  names: string[];
}

export interface AnnouncementCommentView {
  id: string;
  writer: string;
  body: string;
  created_at: string;
  edited: boolean;
  mine: boolean;
}

/** One announcement's reactions and comments as the viewer sees them. */
export interface AnnouncementResponsesView {
  reactions: ReactionTally[];
  comments: AnnouncementCommentView[];
}

/** Shown for someone whose profile the viewer can't read. */
export const UNNAMED_MEMBER = "A member";

/**
 * Rows, oldest first, counted per emoji for each announcement. An emoji keeps
 * the place of its first reaction.
 */
export function tallyReactions(
  rows: readonly ReactionRow[],
  viewerId: string,
  nameOf: (profileId: string) => string,
): Record<string, ReactionTally[]> {
  const byAnnouncement: Record<string, ReactionTally[]> = {};
  for (const row of rows) {
    const tallies = (byAnnouncement[row.announcement_id] ??= []);
    let tally = tallies.find((t) => t.emoji === row.emoji);
    if (!tally) {
      tally = { emoji: row.emoji, count: 0, mine: false, names: [] };
      tallies.push(tally);
    }
    const mine = row.profile_id === viewerId;
    tally.count += 1;
    tally.mine = tally.mine || mine;
    tally.names.push(mine ? "You" : nameOf(row.profile_id));
  }
  return byAnnouncement;
}

// One "You" only: another member's own name can be the same word.
function withoutViewer(names: readonly string[]): string[] {
  const at = names.lastIndexOf("You");
  return names.filter((_, i) => i !== at);
}

/** The tallies after the viewer adds or removes `emoji`; an emoji nobody is left on is dropped. */
export function toggleReaction(tallies: readonly ReactionTally[], emoji: string): ReactionTally[] {
  const current = tallies.find((t) => t.emoji === emoji);
  if (!current) return [...tallies, { emoji, count: 1, mine: true, names: ["You"] }];
  if (!current.mine) {
    return tallies.map((t) =>
      t === current ? { ...t, count: t.count + 1, mine: true, names: [...t.names, "You"] } : t,
    );
  }
  return tallies
    .map((t) =>
      t === current ? { ...t, count: t.count - 1, mine: false, names: withoutViewer(t.names) } : t,
    )
    .filter((t) => t.count > 0);
}

/** The quick reactions, then every other emoji someone used, each with its tally if it has one. */
export function reactionChoices(tallies: readonly ReactionTally[]): { emoji: string; tally: ReactionTally | null }[] {
  const quick: readonly string[] = QUICK_REACTIONS;
  return [
    ...quick.map((emoji) => ({ emoji, tally: tallies.find((t) => t.emoji === emoji) ?? null })),
    ...tallies.filter((t) => !quick.includes(t.emoji)).map((tally) => ({ emoji: tally.emoji, tally })),
  ];
}

/** "3 reactions", or nothing when there are none. */
export function reactionTotalLabel(tallies: readonly ReactionTally[]): string {
  const total = tallies.reduce((sum, t) => sum + t.count, 0);
  if (total === 0) return "";
  return total === 1 ? "1 reaction" : `${total} reactions`;
}
