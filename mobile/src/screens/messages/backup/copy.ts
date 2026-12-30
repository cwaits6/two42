/** The words of the backup screens, decided with the design; tests check them as written. */
export const BACKUP_COPY = {
  offerTitle: "Keep your messages if you get a new phone",
  offerBody: "Your messages are only on this phone. Save your Messages key, and a new phone can bring them back.",
  remindTitle: "Keep your messages if you get a new phone",
  saveToPasswordApp: "Save to password app",
  saveSomewhereElse: "Save somewhere else",
  somewhereElseWarning:
    "Anyone who has this key and can sign in to your account can read your messages. Keep it only where you alone can open it.",
  otherWays: "Other ways to keep it",
  otherWaysTitle: "Other ways to keep your key",
  writeItDown: "Write it down",
  notNow: "Not now",
  writeDownTitle: "Your Messages key",
  writeDownBody: "Write these six groups down and keep them somewhere safe. A new phone asks for this key to restore your messages.",
  copy: "Copy key",
  copied: "Copied",
  copyAgain: "Copy again",
  notCopied: "Couldn't copy the key. Write it down instead.",
  done: "Done",
  notSavedTitle: "Your key wasn't saved",
  noSheetBody: "Your phone couldn't open a save sheet. Copy the key and add it to your password app yourself.",
  notSavedBody: "Copy the key and add it to your password app yourself, or keep it another way.",
  askTitle: "Did your password app save your key?",
  askBody:
    "Your phone doesn't tell two42 what you chose. If you're not sure, look in your password app for \"Messages key\" and check that it has the key below. An older key won't open this backup. If nothing opened, choose No.",
  askYes: "Yes, it's saved",
  askNo: "No, it isn't",
  savedTitle: "Your key is saved",
  savedBody: "Your password app keeps your Messages key. A new phone can fill it in to restore your messages.",
  restoreTitle: "Restore your messages",
  restoreBody: "Enter your Messages key. Your password app can fill it in.",
  keyLabel: "Messages key",
  showKey: "Show key",
  hideKey: "Hide key",
  restore: "Restore messages",
  restoring: "Restoring your messages…",
  wrongKey: "That key doesn't match.",
  startFresh: "Start fresh",
  startFreshTitle: "Start fresh",
  notStartedFresh: "Couldn’t save that on this phone. Try again.",
  startFreshBody: "You'll get new messages from now on. Older messages can't be shown here because only your old phone could read them.",
  back: "Back",
  settingsHelp: "Saved on two42, encrypted. Only your Messages key can open it.",
  turnOn: "Turn on backup",
  turnOff: "Turn off backup",
  newKey: "Make a new key",
  newKeyWarning: "Your old key stops working. Save the new one where you keep your keys.",
  saveKeyTitle: "Save your Messages key",
  newKeyBody: "Choose where to keep your key. A new phone asks for it to restore your messages.",
  cancel: "Cancel",
  settingsTitle: "Messages backup",
  turnOffConfirm: "Your backup is deleted from two42. A new phone can't restore your messages until you turn backup on again.",
  backupOn: "Backup is on.",
  backupOff: "Backup is off.",
} as const;

/** The wait after five tries, with the time it ends in the person's own zone. */
export function waitMessage(time: string): string {
  return `Too many tries. You can try again at ${time}.`;
}

/** The account name on the password app's entry: never the sign-in email, so it can't replace the saved sign-in. */
export const KEY_ACCOUNT = "Messages key";

/** The title on that entry, which would otherwise be the web address. */
export const KEY_TITLE = "two42 Messages Backup Key";

/**
 * What a password app's entry needs. The website is what makes AutoFill offer the key on Restore
 * your messages; `account` is the name the save sheet uses, so both ways make the same entry.
 */
function entryDetails(host: string | null, account: string): string {
  return `${host ? `${host} as the website and ` : ""}${account} as the username.`;
}

/** Adding the key by hand. */
export function addByHandSteps(host: string | null, account: string): string[] {
  return [
    `Tap ${BACKUP_COPY.copy}.`,
    "Open your password app and add a new password. If it already has a Messages key of yours, change that one instead.",
    `Paste the key as the password. Enter ${entryDetails(host, account)}`,
  ];
}

/** Beside Copy key on the page for writing the key down, which has no steps. */
export function passwordAppNote(host: string | null, account: string): string {
  return `To add the key to a password app yourself, copy it and enter ${entryDetails(host, account)}`;
}
