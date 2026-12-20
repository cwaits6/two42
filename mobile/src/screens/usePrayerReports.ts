import type { PrayerComment, PrayerWallRow } from "@/data/types";
import { prayerAuthorLabel } from "@/shared/prayer";
import { commentWriterLabel } from "@/shared/prayerThread";

import { prayerCommentWhere, prayerRequestWhere, useOpenReport } from "./reportTarget";

/** Opens the report screen for a prayer request or one of its comments in the group. */
export function usePrayerReports(groupName: string) {
  const open = useOpenReport();
  return {
    reportRequest: (request: PrayerWallRow) =>
      open({ kind: "prayer_request", id: request.id, writer: prayerAuthorLabel(request), text: request.body, where: prayerRequestWhere(groupName) }),
    reportComment: (comment: PrayerComment) =>
      open({ kind: "prayer_comment", id: comment.id, writer: commentWriterLabel(comment), text: comment.body, where: prayerCommentWhere(groupName) }),
  };
}
