import type { WriteResult } from "@/data/backend";
import type { ReactionInUse } from "@/shared/reactionUsage";
import type { Store } from "@/shared/store";
import type { Viewer } from "@/data/types";

import type { BackupPrompt } from "./backup";

/** Someone in a conversation, or who may be messaged. */
export type ChatPerson = {
  id: string;
  /** Their display name; "Deleted member" for someone whose account is gone. */
  name: string;
  firstName: string;
  /** The stored value of their photo, for `Avatar`. */
  photo: string | null;
  deleted: boolean;
};

export const DELETED_MEMBER = "Deleted member";

/** Shown in place of a message a church admin removed. */
export const REMOVED_BY_CHURCH = "Removed by the church";

/** Whoever may remove anyone's message in a shared chat: the group's leader, the team's lead or the event's host. */
export type Remover = "leader" | "teamLead" | "host";

/** What stands where a deleted message was: its sender's own delete, or a removal by a leader, team lead or host. */
export function deletedLine(removedBy: Remover | null | undefined): string {
  if (removedBy === "leader") return "Removed by a leader";
  if (removedBy === "teamLead") return "Removed by a team lead";
  if (removedBy === "host") return "Removed by a host";
  return "Message deleted";
}
/** Someone whose name couldn't be read just now, which says nothing about whether they are still a member. */
export const NAME_UNAVAILABLE = "Name unavailable";

/**
 * `group`, `team` and `event`: the one chat a group, a serving team or an event has, whose people the
 * server works out: the members, or the event's hosts and everyone Going or Maybe.
 */
export type ConversationKind = "direct" | "chat" | "group" | "team" | "event";

/** A chat nobody adds people to or leaves by hand. */
export const isShared = (kind: ConversationKind): boolean => kind === "group" || kind === "team" || kind === "event";

/** One row of the Messages tab. */
export type ConversationRow = {
  id: string;
  kind: ConversationKind;
  /** The other person's name, the chat's name, its people's first names, the group's name, "<team> · <group>" or "<event> · <group>". */
  title: string;
  /** Everyone in it but the viewer. */
  people: ChatPerson[];
  /** The newest message as one line; null when this phone has opened none. */
  preview: string | null;
  /** When the newest message was sent, or the conversation was first seen on this phone. */
  at: string;
  unread: number;
  /**
   * The first name of the person whose phone has to let this one in, while
   * this phone is listed in the conversation and holds no keys for it yet.
   * In a shared chat, where no one person does, `SOMEONE`.
   */
  notJoinedFor: string | null;
};

/** Stands for whoever in a shared chat is next in the app. */
export const SOMEONE = "someone in this chat";

/**
 * `waiting`: written, and held on this phone until the other person's phone
 * has set up Messages. `failed`: the send did not reach the server.
 */
export type MessageStatus = "sent" | "sending" | "waiting" | "failed";

/** A photo in a message. Its opened file is asked for with `OpenConversation.photo`. */
export type ChatPhoto = { id: string; w: number; h: number };

/** A photo picked to send: a JPEG already resized and re-encoded on this phone. */
export type PickedPhoto = { uri: string; w: number; h: number };

export type ChatMessage = {
  id: string;
  senderId: string;
  mine: boolean;
  text: string;
  /** The ids of the people the text mentions. */
  mentions: string[];
  at: string;
  edited: boolean;
  deleted: boolean;
  /** A church admin removed it: the server said so, never another phone. */
  removedByChurch: boolean;
  status: MessageStatus;
  reactions: ReactionInUse[];
  /** The message this one answers. */
  replyTo: string | null;
  photos: ChatPhoto[];
  /** Deleted by the group's leader, the team's lead or the event's host rather than by its sender. */
  removedBy: Remover | null;
};

export type ConversationView = {
  id: string;
  kind: ConversationKind;
  title: string;
  /** The chat's own name; null for a direct message or a chat nobody named. */
  name: string | null;
  /** Everyone in it but the viewer. */
  people: ChatPerson[];
  /** People who wrote here and are in it no longer, so their messages keep their names. */
  former: ChatPerson[];
  /** Oldest first: the newest messages kept on this phone, and older ones once paged in. */
  messages: ChatMessage[];
  hasOlder: boolean;
  /** The first message that arrived since the viewer last read the conversation. */
  firstUnreadId: string | null;
  /** This phone joined after the conversation had messages, which it can't open. */
  joinedLate: boolean;
  /** Who a `waiting` message waits for, by first name. */
  waitingFor: string | null;
  /** As `ConversationRow.notJoinedFor`. */
  notJoinedFor: string | null;
  /**
   * The viewer's message that shows Seen: in a direct message the newest one the other person has
   * seen; in a shared chat their latest, once someone else has read it.
   */
  seenId: string | null;
  /** In a shared chat, who has read the message `seenId` names. */
  seenBy: ChatPerson[];
  /** The viewer leads the group or the team, or hosts the event, whose chat this is, so may remove anyone's message. */
  canRemoveOthers: boolean;
  /** An event's chat 7 days after the event: it can still be read, and nothing more goes in it. */
  closed: boolean;
  /** First names of the people typing now. */
  typing: string[];
  /** Opened again, and the server hasn't yet said what was written since: `firstUnreadId` may still come. */
  catchingUp?: boolean;
};

/** A conversation that is open on screen. Every write shows at once and settles later. */
export type OpenConversation = Pick<Store<ConversationView>, "get" | "subscribe"> & {
  loadOlder(): Promise<void>;
  /** Shows the message as Sending… and sends it, with its photos; never throws. */
  send(text: string, mentions: string[], extras?: { replyTo?: string | null; photos?: PickedPhoto[] }): void;
  /**
   * The opened photo's file uri: fetched, decrypted and kept on this phone the
   * first time. Null when it can't be fetched or opened.
   */
  photo(photoId: string): Promise<string | null>;
  /** Sends a failed message again, once, under the id it already has. */
  retry(messageId: string): void;
  edit(messageId: string, text: string, mentions: string[]): Promise<WriteResult>;
  /** Deletes the viewer's own message, or removes someone else's when `canRemoveOthers`. */
  remove(messageId: string): Promise<WriteResult>;
  /** Adds the viewer's reaction, or removes it when they have that one. */
  react(messageId: string, emoji: string): Promise<WriteResult>;
  /** The viewer has read to the end: clears unread and tells the others, encrypted. */
  markRead(): void;
  /** The viewer is typing; tells the others at most once every few seconds. */
  typing(): void;
  /** Stops listening. What is held stays, so `resume` can open it again. */
  close(): void;
  /**
   * Opens a closed conversation again, already showing everything this phone has caught up on when the
   * call returns. The promise ends once the server has been asked; it rejects, as refused, when the
   * viewer is no longer in the conversation or its session on this phone has ended.
   */
  resume(): Promise<void>;
};

export type Started = { ok: true; conversationId: string } | { ok: false; message: string };

export type MessagesBackend = {
  /** Whether the church has Messages on. Throws ReadError when it can't be read. */
  messagesEnabled(viewer: Viewer): Promise<boolean>;
  /**
   * Makes this phone ready for Messages: its keys, its registration and its
   * key packages on the first call, a top-up after. Safe to call on every open.
   */
  setUpMessages(viewer: Viewer): Promise<WriteResult>;
  /** Every direct message and chat the viewer is in, and their groups', teams' and events' chats, newest first. Throws ReadError. */
  conversations(viewer: Viewer): Promise<ConversationRow[]>;
  /** The people the viewer may message: those with an account who share a group with them. Throws ReadError. */
  messageablePeople(viewer: Viewer): Promise<ChatPerson[]>;
  startDirect(viewer: Viewer, personId: string): Promise<Started>;
  /** A chat with several people; the name travels encrypted, as a message. */
  startChat(viewer: Viewer, personIds: string[], name: string): Promise<Started>;
  /**
   * The id of the group's chat when the viewer can read it: Messages is on for the church, the
   * group's chat is on and they are in the group. Null otherwise, and when it couldn't be read.
   */
  groupChat(viewer: Viewer, groupId: string): Promise<string | null>;
  /** As `groupChat`, for a serving team the viewer is on. */
  teamChat(viewer: Viewer, teamId: string): Promise<string | null>;
  /** As `groupChat`, for an event the viewer hosts or answered Going or Maybe to. Still there once it has closed. */
  eventChat(viewer: Viewer, eventId: string): Promise<string | null>;
  /** Opens a conversation from what this phone holds, then catches up. Throws ReadError. */
  openConversation(viewer: Viewer, conversationId: string): Promise<OpenConversation>;
  /** Leaves a chat and deletes its messages from this phone. */
  leaveChat(viewer: Viewer, conversationId: string): Promise<WriteResult>;
  /** Whether the viewer muted the conversation; null when it couldn't be read. */
  conversationMuted(viewer: Viewer, conversationId: string): Promise<boolean | null>;
  /** Mutes or unmutes the conversation for the viewer: a muted one sends them no notifications. */
  muteConversation(viewer: Viewer, conversationId: string, muted: boolean): Promise<WriteResult>;
  /**
   * Listens for new messages while the app is in front, and catches up each
   * time it returns there. `onChange` runs when any conversation changed.
   * Sets this phone up for Messages first if it isn't, so messages and notifications arrive before
   * the tab is opened. Returns the stop.
   */
  watchMessages(viewer: Viewer, onChange: () => void): () => void;
  /** Deletes every message and key this phone holds for the person, with their account. */
  forgetMessages(profileId: string): Promise<void>;
  /**
   * The viewer's conversations as this phone holds them, opened, as a JSON file.
   * Opens this phone's Messages first if it isn't open, as the Messages tab does, which can
   * register the phone; the export itself only reads the list and names from the server.
   */
  exportMessages(viewer: Viewer): Promise<Exported>;
} & BackupBackend & LockBackend;

export type Exported = { ok: true; json: string } | { ok: false; message: string };

export type { BackupPrompt };

/**
 * A backup made with a new Messages key. `stored` is false when the server never answered, so
 * nothing may say backup is on: the phone keeps the key and stores the backup again later.
 * `dropped` when a passkey that opened the old backup wasn't confirmed, so it doesn't open this one.
 * Every other answer changed nothing on the server: `needs_key` when no passkey could do it here,
 * `try_again` when the passkey failed in a way that may pass, `declined` when the person cancelled,
 * `stored` when a backup this phone hasn't restored is there, and `changed` when another phone
 * replaced or removed the one this phone kept, which turns backup off here. `already` when this phone
 * has a backup of its own: turning on makes no new key, since the one the person kept would stop working.
 */
export type BackupMade =
  | { ok: true; key: string; stored: boolean; dropped?: true }
  | { ok: false; why: "declined" }
  | { ok: false; why: "needs_key" }
  | { ok: false; why: "try_again" }
  | { ok: false; why: "stored"; stored: UnrestoredBackup }
  | { ok: false; why: "changed" }
  | { ok: false; why: "already"; stored: boolean }
  | { ok: false; why: "failed"; message: string };

/** A stored backup this phone hasn't restored. `fresh` once the person chose Start fresh here, so it may be replaced if they say so. */
export type UnrestoredBackup = { keyId: string; opens: "passkey" | "key"; fresh: boolean };

/**
 * `waiting` while the server hasn't confirmed that it holds this phone's backup. `passkeys`: how many
 * passkeys open it. While `off`, `stored` is what opens a stored backup this phone hasn't restored,
 * left out when there is none and `unknown` when that couldn't be read.
 */
export type BackupStatus = { state: "off" | "waiting" | "on"; passkeys: number; stored?: "passkey" | "key" | "unknown" };

export type Restored =
  | { ok: true }
  | { ok: false; why: "declined" }
  | { ok: false; why: "needs_key" }
  | { ok: false; why: "try_again" }
  | { ok: false; why: "wrong_key" }
  | { ok: false; why: "wait"; until: string }
  | { ok: false; why: "failed"; message: string };

/** `stored` is false while the server hasn't confirmed the backup the key opens. `changed` when another phone made a new key or turned backup off, so this phone's opens nothing; backup is then off here. */
export type HeldKey = { ok: true; key: string; stored: boolean } | { ok: false; why: "changed" | "unreadable" };

/** `another` when the backup stored is one another phone made since: it stays, and backup is off on this phone only. */
export type TurnedOff = { ok: true; another?: true } | { ok: false; message: string };

export type BackupBackend = {
  /** What Messages shows before the list, once this phone is set up: restore, the offer, its one reminder, or nothing. */
  backupPrompt(viewer: Viewer): Promise<BackupPrompt>;
  /** Whether backup is on on this phone; null where Messages can't run on it. */
  backupStatus(viewer: Viewer): Promise<BackupStatus | null>;
  /**
   * Makes a Messages key, keeps it on this phone, and stores a backup sealed
   * with it. With `passkey`, the person's passkey opens the backup too.
   * A stored backup this phone hasn't restored is never replaced, except after
   * Start fresh and only the one `replacing` names, once the person agreed to that.
   * While this phone's own backup is on or waiting, nothing changes: `makeNewKey` replaces its key.
   */
  turnOnBackup(viewer: Viewer, how: "passkey" | "key", replacing?: string): Promise<BackupMade>;
  /**
   * As turning on, in place of the key this backup has. Each passkey that opened the old backup is asked for,
   * one after another, and those the person confirms open the new one. With none confirmed nothing changes.
   */
  makeNewKey(viewer: Viewer): Promise<BackupMade>;
  /** The key this phone holds, to show the person, while it still opens the stored backup as far as the phone can tell. */
  backupKey(viewer: Viewer): Promise<HeldKey>;
  /**
   * The person has copied, shared or said Done to `key`, or closed the offer to show it (no `key`), so Messages
   * no longer offers to show the key this phone holds. Nothing changes when `key` is no longer that one.
   * Can take as long as an upload: don't wait for it to leave a page.
   */
  keySeen(viewer: Viewer, key?: string): Promise<void>;
  /** Deletes the key this phone keeps, and the stored backup it opens. A backup another phone stored since is left. */
  turnOffBackup(viewer: Viewer): Promise<TurnedOff>;
  /** Not now: the offer, or its one reminder, is done with. */
  dismissBackupOffer(viewer: Viewer): Promise<void>;
  /** Opens the stored backup with what the person typed or AutoFill filled, and lays it into this phone's conversations. */
  restoreBackup(viewer: Viewer, typed: string): Promise<Restored>;
  /** The same, with any passkey that opens the backup. */
  restoreWithPasskey(viewer: Viewer): Promise<Restored>;
  /**
   * Restores by itself, once, with the passkey the person just signed in with, on a phone that has no
   * backup on and hasn't started fresh. Never rejects, and shows no failure: the restore page still comes.
   */
  restoreAfterSignIn(viewer: Viewer): Promise<void>;
  /**
   * Whether this phone keeps a backup, one still waiting to be stored included. `locked` when one is stored
   * and it can't be told, because the person's messages are locked here. Opens nothing. Throws ReadError.
   */
  backupOnHere(viewer: Viewer): Promise<boolean | "locked">;
  /** Lets one more passkey open the backup this phone keeps. False when it doesn't, with the backup as it was. */
  openBackupWith(viewer: Viewer, passkey: { id: string; secret: Uint8Array }): Promise<boolean>;
  /** Start fresh: Messages won't ask to restore again. Settings still can, while the backup is stored. */
  startFresh(viewer: Viewer): Promise<void>;
};

/** What the person is told once about messages this phone no longer has. */
export type MessagesNotice = "noPasscode" | "passcodeRemoved" | "expired";

/**
 * What signing out does to the person's messages on this phone: `lock` keeps them locked, `delete`
 * because the phone has no passcode, `none` when it holds none.
 */
export type SignOutChoice = "none" | "lock" | "delete";

/** `warning`: this phone has no passcode, so the messages on it may be deleted; `backupOff` when backup would help too. */
export type MessagesNotices = { notice: MessagesNotice | null; warning: "none" | "backupOn" | "backupOff" };

/** A signed-out person's messages, locked on this phone. Where the lock isn't built in, Messages doesn't open. */
export type LockBackend = {
  /** For the sign-out page. */
  signOutChoice(profileId: string): Promise<SignOutChoice>;
  /**
   * While signing out by hand. `delete` once the person chose it or was told of it; `keep` locks their
   * messages and never deletes them.
   */
  leaveMessages(profileId: string, how: "keep" | "delete"): Promise<void>;
  /**
   * Locks or deletes what this phone holds for people whose sign-in ended, finishes what was cut short,
   * and ends the 90 days. Run on launch, on return to the front and on each change of session.
   */
  sweepMessages(): Promise<void>;
  /** Whether the person's messages are locked here. Shows no prompt. */
  messagesLock(viewer: Viewer): Promise<"open" | "locked">;
  /** Asks for Face ID, Touch ID or the passcode once for each sign-in, or whenever they tap Try again. */
  unlockMessages(viewer: Viewer, tryAgain: boolean): Promise<"open" | "locked">;
  messagesNotices(viewer: Viewer): Promise<MessagesNotices>;
  /** The notice was on screen, so it isn't shown again. */
  noticeShown(viewer: Viewer): Promise<void>;
  dismissPasscodeWarning(viewer: Viewer): Promise<void>;
  /** Whether Home offers to restore: a stored backup this phone hasn't restored, passed on or started fresh from. */
  offerRestoreOnHome(viewer: Viewer): Promise<boolean>;
  /** Not now on Home. */
  dismissRestoreOnHome(viewer: Viewer): Promise<void>;
};
