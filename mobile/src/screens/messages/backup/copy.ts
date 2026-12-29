/** The words of the backup screens, decided with the design; tests check them as written. */
export const BACKUP_COPY = {
  offerTitle: "Messages backup",
  offerBody: "Keep your messages if you get a new phone.",
  turnOn: "Turn on backup",
  useKey: "Use a key instead",
  notNow: "Not now",
  cancel: "Cancel",
  stillOff: "Backup is still off. Tap Turn on backup to try again.",
  onTitle: "Backup is on.",
  onBody: "On a new phone, sign in and use your passkey to bring your messages back.",
  waitingTitle: "Backup isn't on yet",
  waitingBody: "two42 couldn't confirm that your backup was stored. It tries again while the app is open.",
  done: "Done",
  keyTitle: "Your Messages key",
  keyBody:
    "Keep this key somewhere safe, such as a note in a password app. Without a passkey or this key, older messages can't be recovered.",
  keyNotice: "Backup can't be turned on with a passkey right now, so use this key instead.",
  copy: "Copy key",
  copied: "Copied",
  copyAgain: "Copy again",
  notCopied: "Couldn't copy the key. Write it down instead.",
  share: "Share",
  notShared: "Couldn't open the share sheet. Copy the key instead.",
  shareWarning:
    "Anyone who has this key and can sign in to your account can read your messages. Keep it only where you alone can open it.",
  restoreTitle: "Restore your messages",
  restoreBody: "Use the passkey you turned on backup with.",
  restoreMine: "Restore my messages",
  notRestored: "Nothing was restored. Tap Restore my messages to try again.",
  restoreKeyBody: "Enter your Messages key.",
  restoreKeyNotice:
    "This phone or your password app can't open the backup with your passkey. Enter your Messages key. If you don't have it, get it in Settings on your old phone.",
  keyLabel: "Messages key",
  showKey: "Show key",
  hideKey: "Hide key",
  restore: "Restore messages",
  restoring: "Restoring your messages…",
  wrongKey: "That key doesn't match.",
  startFresh: "Start fresh",
  notStartedFresh: "Couldn’t save that on this phone. Try again.",
  startFreshBody: "You'll get new messages from now on. Older messages can't be shown here because only your old phone could read them.",
  back: "Back",
  settingsTitle: "Messages backup",
  settingsHelp: "Saved on two42, encrypted. Only your passkey or your Messages key can open it.",
  backupOff: "Backup is off.",
  getKey: "Get a key to keep",
  noKeyHere: "Couldn't read your key on this phone. Try again.",
  keyChanged: "Your backup was changed or turned off on another phone, so this phone's key no longer opens it. Check Messages backup on that phone.",
  turnOff: "Turn off backup",
  turnOffConfirm: "Your backup is deleted from two42. A new phone can't restore your messages until you turn backup on again.",
  newKey: "Make a new key",
  newKeyBody: "Your old key stops working. Save the new one where you keep your keys.",
  newKeyPasskeyBody:
    "Your old key stops working. Save the new one where you keep your keys. Your phone asks for your passkey, so it opens the new backup too.",
  newKeyDeclined: "Nothing was changed. Your old key still works.",
  newKeyNeedsPasskey:
    "This phone or your password app can't use your passkey, so nothing was changed. To use a key alone, turn off backup, then turn it on with a key.",
} as const;

/** The wait after five tries, with the time it ends in the person's own zone. */
export function waitMessage(time: string): string {
  return `Too many tries. You can try again at ${time}.`;
}

/** The account name earlier versions gave the password app's entry: never the sign-in email, so it can't replace the saved sign-in. */
export const KEY_ACCOUNT = "Messages key";
