import type { NoticeMessage } from "@/screens/groupSettings/Notice";
import { createStore } from "@/shared/store";

const store = createStore<NoticeMessage | null>(null);

/**
 * What a household form tells the page beneath it once it has closed. The form is its own screen,
 * so the sentence is handed over rather than passed down.
 */
export const householdNotice = {
  leave(notice: NoticeMessage) {
    store.set(notice);
  },
  take(): NoticeMessage | null {
    const notice = store.get();
    store.set(null);
    return notice;
  },
};
