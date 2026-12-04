// Copied from components/prayer/PrayerThread.tsx in the web app; keep the two in step.
// Who a comment is from and who a private one reaches, as the thread names them.
import type { PrayerComment as PrayerCommentView, PrayerWallRow } from "@/data/types";

import { prayerAuthorLabel } from "./prayer";

/** A hidden-name comment shows Anonymous to everyone, its writer included; they also see the You badge. */
export function commentWriterLabel(comment: PrayerCommentView): string {
  return prayerAuthorLabel({ ...comment, is_anonymous: comment.hide_name });
}

/** Who a private comment reaches, named only when the request is by name. */
export function askerLabel(row: PrayerWallRow): string {
  const label = prayerAuthorLabel(row);
  return row.is_anonymous || label === "A member" ? "the person who asked" : label;
}
