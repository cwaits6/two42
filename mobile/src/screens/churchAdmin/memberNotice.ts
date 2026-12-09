import type { NoticeMessage } from "@/screens/groupSettings/Notice";

let left: NoticeMessage | null = null;

/**
 * What a member's page above Members ended with, such as a deleted account, for the Members list
 * to show once it is back in front. The page is its own screen, so the sentence is handed over.
 */
export const memberNotice = {
  leave(notice: NoticeMessage) {
    left = notice;
  },
  take(): NoticeMessage | null {
    const notice = left;
    left = null;
    return notice;
  },
};
