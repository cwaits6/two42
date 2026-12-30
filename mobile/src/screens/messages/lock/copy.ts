import type { MessagesNotice, SignOutChoice } from "@/data/messages/types";

/** The words for messages kept locked on a phone, decided with the change; tests check them as written. */
export const LOCK_COPY = {
  locked: "Your messages are locked on this phone.",
  tryAgain: "Try again",
  signOutTitle: "Sign out of two42?",
  signOutLocks: "Your messages stay locked on this phone for 90 days. If you remove the phone's passcode, they can't be opened again.",
  signOutDeletes: "This phone has no passcode, so signing out deletes your messages from it. To keep them, set a passcode first.",
  deleteChoice: "Delete my messages from this phone",
  deleteHelp: "Choose this if you share this phone or are giving it away.",
  signOut: "Sign out",
  cancel: "Cancel",
  noPasscode: "Set a passcode on this phone, or your messages may be deleted from it if you're signed out.",
  noPasscodeNoBackup:
    "Set a passcode on this phone, or your messages may be deleted from it if you're signed out. You can also turn on Messages backup in Settings.",
  dismiss: "Dismiss",
} as const;

export const SIGN_OUT_LINE: Record<SignOutChoice, string | null> = {
  none: null,
  lock: LOCK_COPY.signOutLocks,
  delete: LOCK_COPY.signOutDeletes,
};

/** Said once, at the next visit to Messages after this phone's copy was deleted or could no longer be opened. */
export const NOTICE_LINE: Record<MessagesNotice, string> = {
  noPasscode: "Your messages were deleted from this phone because you were signed out and it had no passcode.",
  passcodeRemoved: "Your older messages can't be opened on this phone because its passcode was removed.",
  expired: "Your older messages were deleted from this phone after 90 days.",
};
