import type { NoticeMessage } from "@/screens/groupSettings/Notice";
import { createStore } from "@/shared/store";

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

let leftForMember: { memberId: string; message: string } | null = null;

/** Counts each invite or link request sent, for the member's page to show it and read again. */
export const memberAccountChanges = createStore(0);

/** What Invite to two42 or Link to account ended with, kept to the member whose page is beneath it. */
export const memberAccountNotice = {
  leave(memberId: string, message: string) {
    leftForMember = { memberId, message };
    memberAccountChanges.set(memberAccountChanges.get() + 1);
  },
  take(memberId: string): string | null {
    const notice = leftForMember;
    leftForMember = null;
    return notice?.memberId === memberId ? notice.message : null;
  },
};
