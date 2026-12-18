import type { WriteResult } from "@/data/backend";
import type { ReactionInUse } from "@/shared/reactionUsage";
import type { Store } from "@/shared/store";
import type { Viewer } from "@/data/types";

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
/** Someone whose name couldn't be read just now, which says nothing about whether they are still a member. */
export const NAME_UNAVAILABLE = "Name unavailable";

/** One row of the Messages tab. */
export type ConversationRow = {
  id: string;
  kind: "direct" | "chat";
  /** The other person's name, the chat's name, or its people's first names. */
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
   */
  notJoinedFor: string | null;
};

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
};

export type ConversationView = {
  id: string;
  kind: "direct" | "chat";
  title: string;
  /** The chat's own name; null for a direct message or a chat nobody named. */
  name: string | null;
  /** Everyone in it but the viewer. */
  people: ChatPerson[];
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
  /** In a direct message, the viewer's newest message the other person has seen. */
  seenId: string | null;
  /** First names of the people typing now. */
  typing: string[];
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
  remove(messageId: string): Promise<WriteResult>;
  /** Adds the viewer's reaction, or removes it when they have that one. */
  react(messageId: string, emoji: string): Promise<WriteResult>;
  /** The viewer has read to the end: clears unread and, in a direct message, tells the other person. */
  markRead(): void;
  /** The viewer is typing; tells the others at most once every few seconds. */
  typing(): void;
  close(): void;
};

export type Started = { ok: true; conversationId: string } | { ok: false; message: string };

export type MessagesBackend = {
  /** Whether the church has Messages on; false when it couldn't be read. */
  messagesEnabled(viewer: Viewer): Promise<boolean>;
  /**
   * Makes this phone ready for Messages: its keys, its registration and its
   * key packages on the first call, a top-up after. Safe to call on every open.
   */
  setUpMessages(viewer: Viewer): Promise<WriteResult>;
  /** Every direct message and chat the viewer is in, newest first. Throws ReadError. */
  conversations(viewer: Viewer): Promise<ConversationRow[]>;
  /** The people the viewer may message: those with an account who share a group with them. Throws ReadError. */
  messageablePeople(viewer: Viewer): Promise<ChatPerson[]>;
  startDirect(viewer: Viewer, personId: string): Promise<Started>;
  /** A chat with several people; the name travels encrypted, as a message. */
  startChat(viewer: Viewer, personIds: string[], name: string): Promise<Started>;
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
   * Does nothing until this phone has been set up. Returns the stop.
   */
  watchMessages(viewer: Viewer, onChange: () => void): () => void;
  /** Deletes every message and key this phone holds for the person: on sign-out and with the account. */
  forgetMessages(profileId: string): Promise<void>;
  /**
   * The viewer's conversations as this phone holds them, opened, as a JSON file.
   * Opens this phone's Messages first if it isn't open, as the Messages tab does, which can
   * register the phone; the export itself only reads the list and names from the server.
   */
  exportMessages(viewer: Viewer): Promise<Exported>;
};

export type Exported = { ok: true; json: string } | { ok: false; message: string };
