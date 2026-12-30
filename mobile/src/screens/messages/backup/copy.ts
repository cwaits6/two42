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
  onBody:
    "On a new phone, sign in and use your passkey to bring your messages back. Without your passkey or a key, your messages can't be opened. You can get a key to keep in Settings, under Messages backup.",
  alreadyBody:
    "It was already on, so nothing was changed. You can get a key to keep in Settings, under Messages backup.",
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
  restoreBody: "Use a passkey that opens your backup.",
  restoreMine: "Restore my messages",
  storedNotice: "two42 already has a backup of your messages. Restore it first, so it isn't lost.",
  tryAgain: "Try again",
  passkeyFailed: "Your passkey couldn't be used just now. Try again. If it keeps happening, use a key instead.",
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
  startFreshBody:
    "You'll get new messages from now on, without your older ones. Your older backup stays on two42, and you can restore it later in Settings, under Messages backup. If you turn on backup on this phone, the new backup replaces the older one.",
  replaceTitle: "Replace your older backup?",
  replaceBody:
    "two42 has an older backup of your messages, and this phone hasn't restored it. If you turn on backup here, that backup is deleted and can't be recovered.",
  replace: "Replace the older backup",
  notReplaced: "Nothing was replaced. Tap Replace the older backup to try again.",
  back: "Back",
  settingsTitle: "Messages backup",
  settingsHelp: "Saved on two42, encrypted. Only your passkey or your Messages key can open it.",
  backupOff: "Backup is off.",
  backupOffHere: "Backup is off on this phone.",
  storedHere: "two42 has a backup of your messages that this phone hasn't restored.",
  storedUnknown: "Couldn't check whether two42 has a backup of your messages. Check your connection and try again.",
  getKey: "Get a key to keep",
  noKeyHere: "Couldn't read your key on this phone. Try again.",
  keyChanged: "Your backup was changed or turned off on another phone, so this phone's key no longer opens it. Check Messages backup on that phone.",
  turnOff: "Turn off backup",
  turnOffConfirm:
    "Your backup is deleted from two42, and backup stops on your other phones that share it. A new phone can't restore your messages until you turn backup on again.",
  turnedOffHere:
    "Backup was turned off on this phone only. Another phone has stored a newer backup, and it is still on two42. To delete that one, turn off backup on that phone.",
  newKey: "Make a new key",
  newKeyBody: "Your old key stops working. Save the new one where you keep your keys.",
  newKeyPasskeyBody:
    "Your old key stops working. Save the new one where you keep your keys. Your phone asks for your passkey, so it opens the new backup too.",
  newKeyPasskeysBody:
    "Your old key stops working. Save the new one where you keep your keys. Your phone asks for each passkey that opens your backup. A passkey you don't confirm stops opening it.",
  newKeyDropped: "A passkey you didn't confirm no longer opens your backup.",
  newKeyDeclined: "Nothing was changed. Your old key still works.",
  newKeyTryAgain: "Your passkey couldn't be used just now, so nothing was changed. Try again.",
  unseenTitle: "See your new key",
  unseenBody:
    "You have a new Messages key. If you haven't saved it yet, save it now. A key you saved before it may no longer open your backup. You can also see your key in Settings, under Messages backup.",
  unseenShow: "Show my key",
  newKeyNeedsPasskey:
    "This phone or your password app can't use your passkey, so nothing was changed. To use a key alone, turn off backup, then turn it on with a key.",
} as const;

/** The wait after five tries, with the time it ends in the person's own zone. */
export function waitMessage(time: string): string {
  return `Too many tries. You can try again at ${time}.`;
}

/** The account name earlier versions gave the password app's entry: never the sign-in email, so it can't replace the saved sign-in. */
export const KEY_ACCOUNT = "Messages key";
