// Copied from lib/prayer/comments.ts in the web app; keep the two in step.
// The table holds only sealed text and cannot check its length, so the limit lives here.
import type { PrayerComment as PrayerCommentView } from "@/data/types";

export const COMMENT_TEXT_MAX = 500;

/** The comment under the name of its hidden writer, for a page that shows it. */
export function withHiddenWriter(comment: PrayerCommentView): PrayerCommentView {
  const { hidden_writer: hidden, ...rest } = comment;
  return hidden && !comment.hide_name ? { ...rest, ...hidden } : rest;
}
