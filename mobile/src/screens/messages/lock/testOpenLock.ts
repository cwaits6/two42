import type { LockBackend } from "@/data/messages/types";

/** For a screen test's backend: a phone whose messages aren't locked, with nothing to say about it. */
export const openLock = (): Pick<LockBackend, "unlockMessages" | "messagesNotices" | "noticeShown" | "dismissPasscodeWarning" | "offerRestoreOnHome"> => ({
  unlockMessages: async () => "open",
  messagesNotices: async () => ({ notice: null, warning: "none" }),
  noticeShown: async () => {},
  dismissPasscodeWarning: async () => {},
  offerRestoreOnHome: async () => false,
});
