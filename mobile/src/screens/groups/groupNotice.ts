import { createStore } from "@/shared/store";

/**
 * What the Add or Request a group form tells the member once it has closed, shown by the Find a group
 * list beneath it. The form is its own screen, so the sentence is handed over rather than passed down.
 */
export type Notice = { text: string; failed: boolean };

const store = createStore<Notice | null>(null);

export const groupNotice = {
  leave(text: string, failed = false) {
    store.set({ text, failed });
  },
  take(): Notice | null {
    const notice = store.get();
    store.set(null);
    return notice;
  },
};
