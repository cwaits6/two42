import type { IconName } from "@/ui/Icon";

import { credentials, type Biometry } from "../../../modules/two42-credentials";

/** What the phone asks for, by the name its owner knows. Null, as on Android, where it may be a face, a fingerprint or a PIN. */
export function passkeyWords(biometry: Biometry | null) {
  if (!biometry)
    return {
      signIn: "Sign in with a passkey",
      offer: "Sign in with a passkey next time.",
      about: "A passkey signs you in with your face, fingerprint or screen lock. Your password still works.",
    };
  const name = biometry === "face" ? "Face ID" : "Touch ID";
  return {
    signIn: `Sign in with ${name}`,
    offer: `Sign in with ${name} next time.`,
    about: `A passkey signs you in with ${name} or your passcode. Your password still works.`,
  };
}

/** The icon beside those words: the one the phone itself shows when it asks. */
export function passkeyIcon(biometry: Biometry | null): IconName {
  if (!biometry) return "passkey";
  return biometry === "face" ? "faceId" : "touchId";
}

export const PASSKEY_ICON = passkeyIcon(credentials?.biometry?.() ?? null);

/** The words about passkeys. Those the web app shows too are its own, and passkeys.test.ts checks they match. */
export const PASSKEY_COPY = {
  ...passkeyWords(credentials?.biometry?.() ?? null),
  none: "No passkey? Sign in with your email and password.",
  deleted: "That passkey no longer signs you in. Sign in with your email and password.",
  failed: "Couldn't sign in with your passkey. Try again, or use your password.",
  add: "Add a passkey",
  notNow: "Not now",
  cancel: "Cancel",
  title: "Passkeys",
  empty: "You have no passkeys.",
  unnamed: "Passkey",
  added: "Passkey added.",
  deletedDone: "Passkey deleted.",
  excluded: "Your password app already has a passkey for two42.",
  full: "You already have 10 passkeys. Delete one first.",
  notAdded: "Couldn't add a passkey. Try again.",
  notDeleted: "Couldn't delete the passkey. Try again.",
  notDeletedAll: "Couldn't delete your passkeys. Try again.",
  delete: "Delete",
  deleteTitle: "Delete this passkey?",
  deleteBody: "It stops signing you in right away. You can still sign in with your password.",
  deleteConfirm: "Delete passkey",
  opensBackup:
    "This passkey also opens your Messages backup. Get a key in the phone app first, or keep the passkey in your password app.",
  deleteAllTitle: "Delete your passkeys too?",
  deleteAllBody: "If someone else got into your account, they may have added a passkey.",
  deleteAllConfirm: "Delete passkeys",
  keepAll: "Keep them",
  unreadTitle: "Couldn't check your passkeys",
  unreadBody: "If someone else got into your account, they may have added a passkey. Try again, or check later in Settings, under Passkeys.",
  tryAgain: "Try again",
  warnTitle: "Restore your messages first?",
  warnBody:
    "A passkey you deleted still opens your Messages backup. A new passkey may replace it in your password app, and the new one won't open the backup. Restore your messages in the phone app or get a key there first.",
} as const;

/** What only the phone app says: a passkey added while backup is on here that doesn't open it. */
export const CLOSED_COPY = {
  body: "You can sign in with this passkey, but it doesn't open your Messages backup. Get a key to keep, so you can still restore your messages.",
  getKey: "Get a key to keep",
} as const;

/** What only an iPhone that already has a passkey on the account says: before iOS 17.4 it could replace that one. */
export const TOO_OLD = "This iPhone needs iOS 17.4 or later to add another passkey.";
