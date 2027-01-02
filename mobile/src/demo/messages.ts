import { ReadError, type WriteResult } from "@/data/backend";
import {
  DELETED_MEMBER,
  REMOVED_BY_CHURCH,
  deletedLine,
  isShared,
  type BackupMade,
  type UnrestoredBackup,
  type ChatMessage,
  type ChatPerson,
  type ChatPhoto,
  type ConversationKind,
  type ConversationRow,
  type ConversationView,
  type MessageStatus,
  type MessagesBackend,
  type OpenConversation,
  type Remover,
  type Restored,
} from "@/data/messages/types";
import { backupPrompt, readKey, type BackupRecord, NO_BACKUP_RECORD } from "@/data/messages/backup";
import { messagesExport } from "@/data/messages/export";
import type { Viewer } from "@/data/types";
import { displayName, type NameParts } from "@/shared/names";
import type { ReactionInUse } from "@/shared/reactionUsage";
import { createStore, type Store } from "@/shared/store";

/** The demo conversations, in the order a fresh list shows them. */
export const DEMO_CONVERSATIONS = {
  /** A direct message with history, an unread run and a scripted reply. */
  direct: "ce000000-0000-0000-0000-000000000001",
  /** A named chat with a deleted member in it. */
  chat: "ce000000-0000-0000-0000-000000000002",
  /** A direct message the viewer wrote in before the other person's phone set up Messages. */
  waiting: "ce000000-0000-0000-0000-000000000003",
  /** A direct message someone else started, which this phone has not been let into yet. */
  notJoined: "ce000000-0000-0000-0000-000000000004",
} as const;

export const DEMO_CHAT_NAME = "Meal train";

/** Someone who sent a message in the demo chat and whose account is gone. */
export const DEMO_DELETED_MEMBER = "a0000000-0000-0000-0000-0000000009de";

/** A message with exactly this text fails to send, so the simulator flow can show Not sent and try again. */
export const DEMO_FAILING_TEXT = "fail";

export const DEMO_REPLY_TEXT = "Sounds good.";

/** In the demo chat: a question answered at once, joined by the line, and one answered after other messages. */
export const DEMO_THREAD = {
  /** Answered by the next message. */
  joined: "ce100000-0000-0000-0000-0000000000a1",
  /** Answered by the viewer, with other messages between. */
  apart: "ce100000-0000-0000-0000-0000000000a2",
} as const;

/** The church's Messages switch in the demo; a test turns it off for the four-tab case. */
export const demoMessages = { on: true };

/** How many messages a conversation opens with, and how many each page of older ones adds. */
export const DEMO_PAGE = 30;

const SEND_MS = 300;
const TYPING_MS = 600;
const REPLY_MS = 1000;

// The people the fixtures are with, in order; the viewer is skipped when they are one of them.
const PARTNERS = [
  "a0000000-0000-0000-0000-000000000101",
  "a0000000-0000-0000-0000-000000000102",
  "a0000000-0000-0000-0000-000000000105",
  "a0000000-0000-0000-0000-000000000108",
  "a0000000-0000-0000-0000-000000000109",
  "a0000000-0000-0000-0000-000000000110",
];

type SharedKind = "group" | "team" | "event";

/** A group's, a team's or an event's chat as the fixtures have it now. */
export type DemoSharedChat = {
  kind: SharedKind;
  /** The group's id, the team's or the event's. */
  id: string;
  /** The group's name, "<team> · <group>" or "<event> · <group>". */
  title: string;
  /** Whether the chat is on, by every setting that decides it. */
  on: boolean;
  members: string[];
  /** The group's leaders, the team's leads or the event's hosts. */
  leads: string[];
  /** When an event's chat turns read-only. */
  closesAt?: number;
  /** Nobody has written in it: an event added on this phone. */
  empty?: boolean;
};

const REMOVED_BY: Record<SharedKind, Remover> = { group: "leader", team: "teamLead", event: "host" };

/** The conversation a demo group's, team's or event's chat is. */
export function demoSharedChatId(kind: SharedKind, id: string): string {
  // The source id's first and last parts both go in: fixture groups differ in either.
  return `ce${{ group: "6", team: "7", event: "9" }[kind]}00000-${id.slice(0, 4)}-${id.slice(4, 8)}-0000-${id.slice(-12)}`;
}

export type DemoMessagesWorld = {
  name(profileId: string): NameParts;
  /** The stored value of the person's photo. */
  photo(profileId: string): string | null;
  /** Everyone who signs in and whose account still exists. */
  accounts(): string[];
  /** Whether the person's account was deleted. */
  gone(profileId: string): boolean;
  now?: () => number;
  /** Every group's, team's and event's chat; absent where the fixtures have no groups. */
  sharedChats?: () => DemoSharedChat[];
  /** A bundled picture the demo chat shows as a sent photo. */
  samplePhoto?: () => { uri: string; w: number; h: number } | null;
  /** Runs something later and returns its cancel; tests pass their own so nothing sleeps. */
  later?: (run: () => void, ms: number) => () => void;
  /** Either person has blocked the other, as the safety backend keeps it; absent means nobody is blocked. */
  blockedBetween?: (a: string, b: string) => boolean;
};

type Message = {
  id: string;
  senderId: string;
  text: string;
  mentions: string[];
  at: string;
  edited: boolean;
  deleted: boolean;
  /** A church admin removed it, as the server would say. */
  removedByChurch?: boolean;
  status: MessageStatus;
  /** Who reacted with each emoji, oldest first. */
  reactions: { emoji: string; by: string[] }[];
  replyTo?: string;
  photos?: (ChatPhoto & { uri: string })[];
  removedBy?: Remover;
};

type Conversation = {
  id: string;
  kind: ConversationKind;
  name: string | null;
  /** Everyone in it but the viewer; for a shared chat, read from the fixtures instead. */
  people: string[];
  /** The group, team or event whose chat this is. */
  of?: string;
  joinedLate?: boolean;
  /** Who has seen the message `seenId` names, in a shared chat. */
  seenBy?: string[];
  messages: Message[];
  createdAt: string;
  unread: number;
  firstUnreadId: string | null;
  seenId: string | null;
  /** The other person's phone has not set up Messages, so what the viewer writes waits. */
  waiting: boolean;
  notJoined: boolean;
  /** A send here gets an answer a second later. */
  replies: boolean;
  muted?: boolean;
  typing: string[];
  open: Set<Handle>;
};

type Handle = { store: Store<ConversationView>; shown: number; timers: Set<Timer> };
type Timer = { cancel: () => void; run: () => void; settles: boolean };
type World = {
  conversations: Conversation[];
  watchers: Set<() => void>;
  serial: number;
  /** The event chats the viewer was seen not to be in: joining one later shows nothing from before. */
  outside: Set<string>;
};

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** The key the demo makes every time, so a simulator flow can type it back. */
export const DEMO_MESSAGES_KEY = "7Q2M9KXD4HTW3BNR6CVJ8PZF";

/**
 * Set before Messages opens, the demo offers to restore a backup, as a new phone would. `passkey`
 * is what the demo's passkey does: gives its secret, is cancelled, gives none, fails for now, or
 * can't be asked for because the server never answers.
 */
export const demoBackup: { stored: "passkey" | "key" | null; passkey: "works" | "declined" | "needs_key" | "try_again" | "offline" } = {
  stored: null,
  passkey: "works",
};

/** Names the demo's one stored backup. */
const DEMO_KEY_ID = "ce200000-0000-4000-8000-000000000001";

/** Oliver Stubbins, whose backup is stored before his first sign-in, so a simulator flow opens Messages at the restore page. */
export const DEMO_RESTORES = "a0000000-0000-0000-0000-000000000125";
/** How long the demo's unconfirmed backup waits, as the real one's next try does. */
export const DEMO_WAITING_MS = 30_000;

/** Messages for the demo build: fixtures held in memory, with no keys, files or server. */
export function createDemoMessages(world: DemoMessagesWorld): MessagesBackend {
  const now = world.now ?? Date.now;
  const later =
    world.later ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
  const worlds = new Map<string, World>();

  const person = (id: string): ChatPerson => {
    if (id === DEMO_DELETED_MEMBER || world.gone(id)) {
      return { id, name: DELETED_MEMBER, firstName: DELETED_MEMBER, photo: null, deleted: true };
    }
    const name = world.name(id);
    return {
      id,
      name: displayName(name),
      firstName: name.preferred_name?.trim() || name.first_name?.trim() || displayName(name),
      photo: world.photo(id),
      deleted: false,
    };
  };

  function seed(me: string): World {
    const [direct, chatA, chatB, waiting, notJoined] = PARTNERS.filter((id) => id !== me);
    const ago = (ms: number) => new Date(now() - ms).toISOString();
    let serial = 0;
    const message = (senderId: string, text: string, msAgo: number, more: Partial<Message> = {}): Message => ({
      id: `ce100000-0000-0000-0000-${String(++serial).padStart(12, "0")}`,
      senderId,
      text,
      mentions: [],
      at: ago(msAgo),
      edited: false,
      deleted: false,
      status: "sent",
      reactions: [],
      ...more,
    });

    // Older history, so the conversation has more than it opens with.
    const history: Message[] = [];
    for (let i = 0; i < 70; i++) {
      const mine = i % 2 === 1;
      history.push(
        message(mine ? me : direct, mine ? `Thanks, got it (${i + 1}).` : `Note ${i + 1} from last month.`, 30 * DAY - i * 6 * 60 * MINUTE),
      );
    }
    const viewerName = displayName(world.name(me));
    const sample = world.samplePhoto?.() ?? null;
    const seen = message(me, "I can bring chairs.", 50 * MINUTE);
    const firstUnread = message(direct, "Thank you!", 12 * MINUTE);
    const directMessages = [
      ...history,
      message(direct, "Are you coming on Thursday?", 2 * DAY + 3 * 60 * MINUTE),
      message(me, "Yes, we’ll both be there.", 2 * DAY + 3 * 60 * MINUTE - 2 * MINUTE, {
        reactions: [{ emoji: "❤️", by: [direct] }],
      }),
      message(direct, "Good. Dinner starts at 6:30.", DAY + 2 * 60 * MINUTE, {
        edited: true,
        reactions: [{ emoji: "👍", by: [me] }],
      }),
      message(direct, `@${viewerName} can you bring chairs?`, 80 * MINUTE, { mentions: [me] }),
      seen,
      firstUnread,
      message(direct, "Six should be enough.", 11 * MINUTE),
      message(direct, "See you Thursday.", 10 * MINUTE),
    ];

    const base = { name: null, unread: 0, firstUnreadId: null, seenId: null, waiting: false, notJoined: false, replies: false };
    const fresh = () => ({ typing: [] as string[], open: new Set<Handle>() });
    return {
      watchers: new Set(),
      serial: 0,
      outside: new Set(),
      conversations: [
        {
          ...base,
          ...fresh(),
          id: DEMO_CONVERSATIONS.direct,
          kind: "direct",
          people: [direct],
          messages: directMessages,
          createdAt: ago(31 * DAY),
          unread: 3,
          firstUnreadId: firstUnread.id,
          seenId: seen.id,
          replies: true,
        },
        {
          ...base,
          ...fresh(),
          id: DEMO_CONVERSATIONS.chat,
          kind: "chat",
          name: DEMO_CHAT_NAME,
          people: [chatA, chatB, DEMO_DELETED_MEMBER],
          messages: [
            message(chatA, "Who can take Tuesday?", 3 * DAY, { id: DEMO_THREAD.apart }),
            message(DEMO_DELETED_MEMBER, "I had Tuesday, but I can’t now.", 3 * DAY - 20 * MINUTE),
            message(chatA, "", 3 * DAY - 30 * MINUTE, { removedByChurch: true }),
            message(me, "I’ll take Tuesday.", 3 * DAY - 40 * MINUTE, { replyTo: DEMO_THREAD.apart }),
            message(chatA, "Does anyone have a slow cooker?", 6 * 60 * MINUTE, { id: DEMO_THREAD.joined }),
            message(chatB, "We have two.", 6 * 60 * MINUTE - 5 * MINUTE, { replyTo: DEMO_THREAD.joined }),
            ...(sample
              ? [message(chatB, "", 5 * 60 * MINUTE + 10 * MINUTE, { photos: [{ id: "ce500000-0000-0000-0000-000000000001", ...sample }] })]
              : []),
            message(chatB, "I have Wednesday.", 5 * 60 * MINUTE),
          ],
          createdAt: ago(4 * DAY),
        },
        {
          ...base,
          ...fresh(),
          id: DEMO_CONVERSATIONS.waiting,
          kind: "direct",
          people: [waiting],
          messages: [message(me, "Welcome to the group!", 6 * 60 * MINUTE, { status: "waiting" })],
          createdAt: ago(6 * 60 * MINUTE),
          waiting: true,
        },
        {
          ...base,
          ...fresh(),
          id: DEMO_CONVERSATIONS.notJoined,
          kind: "direct",
          people: [notJoined],
          messages: [],
          createdAt: ago(8 * 60 * MINUTE),
          notJoined: true,
        },
      ],
    };
  }

  const sharedOf = (c: Conversation): DemoSharedChat | null =>
    isShared(c.kind) ? (world.sharedChats?.().find((chat) => chat.kind === c.kind && chat.id === c.of) ?? null) : null;

  /** Everyone in the conversation but the viewer. */
  const peopleIn = (c: Conversation, me: string): string[] => (c.of ? (sharedOf(c)?.members ?? []).filter((id) => id !== me) : c.people);

  /** Whether the viewer has the conversation now: a shared chat only while it is on and they are in it. */
  const readable = (c: Conversation, me: string): boolean => {
    if (!c.of) return true;
    const chat = sharedOf(c);
    return demoMessages.on && !!chat && chat.on && chat.members.includes(me);
  };

  const leads = (c: Conversation, me: string): boolean => sharedOf(c)?.leads.includes(me) ?? false;

  /** Past an event's close the chat can only be read. */
  const isClosed = (c: Conversation): boolean => {
    const closesAt = sharedOf(c)?.closesAt;
    return closesAt !== undefined && now() >= closesAt;
  };

  /** A shared chat the viewer has not opened yet gets its fixture messages. */
  function seedShared(w: World, me: string): void {
    for (const chat of world.sharedChats?.() ?? []) {
      const id = demoSharedChatId(chat.kind, chat.id);
      if (!chat.members.includes(me)) {
        if (chat.kind === "event") {
          w.outside.add(id);
          w.conversations = w.conversations.filter((c) => c.id !== id);
        }
        continue;
      }
      if (w.conversations.some((c) => c.id === id)) continue;
      const [a, b] = chat.members.filter((m) => m !== me);
      const ago = (ms: number) => new Date(now() - ms).toISOString();
      let n = 0;
      const message = (senderId: string, text: string, msAgo: number, more: Partial<Message> = {}): Message => ({
        id: `ce8${{ group: "0", team: "1", event: "2" }[chat.kind]}0000-${chat.id.slice(0, 4)}-${chat.id.slice(4, 8)}-${String(++n).padStart(4, "0")}-${chat.id.slice(-12)}`,
        senderId,
        text,
        mentions: [],
        at: ago(msAgo),
        edited: false,
        deleted: false,
        status: "sent",
        reactions: [],
        ...more,
      });
      const group = chat.kind === "group";
      const event = chat.kind === "event";
      const messages: Message[] = [];
      let mine: Message | null = null;
      if (event) {
        if (!chat.empty && !w.outside.has(id)) {
          if (a) messages.push(message(a, "What time should we be there to set up?", 26 * 60 * MINUTE));
          if (b) messages.push(message(b, "", 25 * 60 * MINUTE, { deleted: true, removedBy: "host" }));
          if (b) messages.push(message(b, "We can bring a cooler.", 24 * 60 * MINUTE));
        }
      } else {
        if (a) messages.push(message(a, group ? "Who is bringing snacks on Thursday?" : "Thanks for serving this week.", 26 * 60 * MINUTE));
        if (group && b) messages.push(message(b, "", 25 * 60 * MINUTE, { deleted: true, removedBy: "leader" }));
        if (group && b) messages.push(message(b, "We can bring drinks.", 24 * 60 * MINUTE));
        mine = message(me, group ? "I can bring fruit." : "Glad to help.", 23 * 60 * MINUTE);
        messages.push(mine);
      }
      w.conversations.push({
        id,
        kind: chat.kind,
        of: chat.id,
        name: null,
        people: [],
        messages,
        createdAt: ago(5 * DAY),
        unread: 0,
        firstUnreadId: null,
        seenId: group && a && mine ? mine.id : null,
        seenBy: group ? [a, b].filter((p): p is string => !!p) : [],
        joinedLate: group || (event && w.outside.has(id)),
        waiting: false,
        notJoined: false,
        replies: false,
        typing: [],
        open: new Set(),
      });
    }
  }

  const backups = new Map<string, { record: BackupRecord; tries: number[]; stored: "passkey" | "key" | null; waitingUntil: number }>();
  function backupOf(me: string) {
    let found = backups.get(me);
    if (!found) backups.set(me, (found = { record: { ...NO_BACKUP_RECORD }, tries: [], stored: demoBackup.stored ?? (me === DEMO_RESTORES ? "passkey" : null), waitingUntil: 0 }));
    return found;
  }

  function sealed(me: string, how: "passkey" | "key"): BackupMade {
    const b = backupOf(me);
    const fresh = b.stored !== null && b.record.fresh;
    b.record = { ...b.record, on: true, decided: true, fresh: false, offeredAt: b.record.offeredAt ?? new Date(now()).toISOString() };
    // Turning on after Start fresh, while the old backup is still stored, is the one time the demo's server gives no answer.
    const answered = !fresh;
    b.waitingUntil = answered ? 0 : now() + DEMO_WAITING_MS;
    b.stored = how;
    return { ok: true, key: DEMO_MESSAGES_KEY, stored: answered };
  }

  /** The stored backup while this phone hasn't restored it. */
  function unrestored(me: string): UnrestoredBackup | null {
    const b = backupOf(me);
    return b.stored && !b.record.on ? { keyId: DEMO_KEY_ID, opens: b.stored, fresh: b.record.fresh } : null;
  }

  /** One of the five tries an hour, shared by the key and the passkey. */
  function restored(me: string, key: string): Restored {
    const b = backupOf(me);
    if (!b.stored) return { ok: false, why: "failed", message: "There’s no backup of your messages to restore." };
    const at = now();
    b.tries = b.tries.filter((t) => t > at - 60 * MINUTE);
    if (b.tries.length >= 5) return { ok: false, why: "wait", until: new Date(b.tries[0] + 60 * MINUTE).toISOString() };
    b.tries.push(at);
    if (key !== DEMO_MESSAGES_KEY) return { ok: false, why: "wrong_key" };
    b.record = { ...b.record, on: true, decided: true, fresh: false, offeredAt: b.record.offeredAt ?? new Date(at).toISOString() };
    return { ok: true };
  }

  function worldOf(me: string): World {
    let found = worlds.get(me);
    if (!found) worlds.set(me, (found = seed(me)));
    seedShared(found, me);
    return found;
  }

  const titleOf = (c: Conversation, me: string) => {
    if (c.of) return sharedOf(c)?.title ?? { group: "Group chat", team: "Team chat", event: "Event chat" }[c.kind as SharedKind];
    const people = peopleIn(c, me).map(person);
    if (c.kind === "direct") return people[0]?.name ?? DELETED_MEMBER;
    return c.name ?? people.map((p) => p.firstName).join(", ");
  };

  const reactionsOf = (m: Message, me: string): ReactionInUse[] =>
    m.reactions
      .filter((r) => r.by.length > 0)
      .map((r) => ({
        emoji: r.emoji,
        count: r.by.length,
        mine: r.by.includes(me),
        names: r.by.map((id) => (id === me ? "You" : person(id).firstName)),
      }));

  const shownMessage = (m: Message, me: string): ChatMessage => ({
    id: m.id,
    senderId: m.senderId,
    mine: m.senderId === me,
    text: m.text,
    mentions: m.mentions,
    at: m.at,
    edited: m.edited,
    deleted: m.deleted,
    removedByChurch: m.removedByChurch === true,
    status: m.status,
    reactions: reactionsOf(m, me),
    replyTo: m.replyTo ?? null,
    photos: m.deleted || m.removedByChurch ? [] : (m.photos ?? []).map(({ id, w, h }) => ({ id, w, h })),
    removedBy: m.deleted ? (m.removedBy ?? null) : null,
  });

  function view(c: Conversation, me: string, shown: number): ConversationView {
    const current = peopleIn(c, me);
    const people = current.map(person);
    const former = [...new Set(c.messages.map((m) => m.senderId))].filter((id) => id !== me && !current.includes(id)).map(person);
    return {
      id: c.id,
      kind: c.kind,
      title: titleOf(c, me),
      name: c.name,
      people,
      former,
      messages: c.messages.slice(-shown).map((m) => shownMessage(m, me)),
      hasOlder: c.messages.length > shown,
      firstUnreadId: c.firstUnreadId,
      joinedLate: c.joinedLate === true,
      waitingFor: c.waiting ? (people[0]?.firstName ?? null) : null,
      notJoinedFor: c.notJoined ? (people[0]?.firstName ?? null) : null,
      seenId: c.seenId,
      seenBy: c.seenId ? (c.seenBy ?? []).map(person) : [],
      canRemoveOthers: leads(c, me) && !isClosed(c),
      closed: isClosed(c),
      typing: c.typing,
    };
  }

  function changed(w: World, c: Conversation, me: string) {
    for (const handle of c.open) handle.store.set(view(c, me, handle.shown));
    for (const watcher of [...w.watchers]) watcher();
  }

  const textOf = (m: Message) => m.text || ((m.photos?.length ?? 0) === 1 ? "Photo" : `${m.photos?.length ?? 0} photos`);

  function row(c: Conversation, me: string): ConversationRow {
    const people = peopleIn(c, me).map(person);
    const last = c.messages[c.messages.length - 1];
    return {
      id: c.id,
      kind: c.kind,
      title: titleOf(c, me),
      people,
      preview: !last ? null : last.removedByChurch ? REMOVED_BY_CHURCH : last.deleted ? deletedLine(last.removedBy) : last.senderId === me ? `You: ${textOf(last)}` : textOf(last),
      at: last?.at ?? c.createdAt,
      unread: c.unread,
      notJoinedFor: c.notJoined ? (people[0]?.firstName ?? null) : null,
    };
  }

  const newId = (w: World, kind: "2" | "3" | "4") => `ce${kind}00000-0000-0000-0000-${String(++w.serial).padStart(12, "0")}`;

  function start(w: World, kind: "direct" | "chat", people: string[], name: string | null): Conversation {
    const conversation: Conversation = {
      id: newId(w, "2"),
      kind,
      name,
      people,
      messages: [],
      createdAt: new Date(now()).toISOString(),
      unread: 0,
      firstUnreadId: null,
      seenId: null,
      waiting: false,
      notJoined: false,
      replies: false,
      typing: [],
      open: new Set(),
    };
    w.conversations.push(conversation);
    return conversation;
  }

  const blockedBetween = (a: string, b: string) => world.blockedBetween?.(a, b) ?? false;
  const messageable = (me: string) => world.accounts().filter((id) => id !== me && !world.gone(id) && !blockedBetween(me, id));

  function open(w: World, c: Conversation, me: string): OpenConversation {
    const handle: Handle = { store: createStore(view(c, me, DEMO_PAGE)), shown: DEMO_PAGE, timers: new Set() };
    c.open.add(handle);
    let closed = false;

    const after = (ms: number, settles: boolean, run: () => void) => {
      const timer: Timer = {
        settles,
        run: () => {
          handle.timers.delete(timer);
          run();
        },
        cancel: later(() => timer.run(), ms),
      };
      handle.timers.add(timer);
    };
    const find = (id: string) => c.messages.find((m) => m.id === id);
    // A shared chat turned off, left or closed takes no change.
    const shut = () => !readable(c, me) || isClosed(c);
    const SHUT: WriteResult = { ok: false, message: "You're no longer in this chat." };
    const mine = (id: string): Message | WriteResult => {
      if (shut()) return SHUT;
      const found = find(id);
      if (!found || found.deleted) return { ok: false, message: "That message is gone." };
      if (found.senderId !== me) return { ok: false, message: "You can only change your own messages." };
      return found;
    };

    function reply() {
      const other = person(peopleIn(c, me)[0]);
      after(TYPING_MS, false, () => {
        c.typing = [other.firstName];
        changed(w, c, me);
      });
      after(REPLY_MS, false, () => {
        c.typing = [];
        c.messages.push({
          id: newId(w, "3"),
          senderId: other.id,
          text: DEMO_REPLY_TEXT,
          mentions: [],
          at: new Date(now()).toISOString(),
          edited: false,
          deleted: false,
          status: "sent",
          reactions: [],
        });
        changed(w, c, me);
      });
    }

    function deliver(message: Message, fails: boolean) {
      message.status = "sending";
      changed(w, c, me);
      after(SEND_MS, true, () => {
        message.status = fails ? "failed" : "sent";
        changed(w, c, me);
        if (!fails && c.replies && !closed) reply();
      });
    }

    return {
      get: handle.store.get,
      subscribe: handle.store.subscribe,
      async loadOlder() {
        handle.shown += DEMO_PAGE;
        handle.store.set(view(c, me, handle.shown));
      },
      send(text, mentions, extras = {}) {
        if (shut()) return;
        // The server refuses a direct message between two people when either has blocked the other.
        if (c.kind === "direct" && c.people[0] && blockedBetween(me, c.people[0])) return;
        const trimmed = text.trim();
        const photos = (extras.photos ?? []).slice(0, 4).map((p) => ({ id: newId(w, "4"), uri: p.uri, w: p.w, h: p.h }));
        if (!trimmed && photos.length === 0) return;
        const replyTo = extras.replyTo && find(extras.replyTo) ? extras.replyTo : undefined;
        const message: Message = {
          id: newId(w, "3"),
          senderId: me,
          text: trimmed,
          mentions,
          ...(replyTo && { replyTo }),
          ...(photos.length > 0 && { photos }),
          at: new Date(now()).toISOString(),
          edited: false,
          deleted: false,
          status: "waiting",
          reactions: [],
        };
        c.messages.push(message);
        // Seen sits under the latest message, and nobody has read this one yet.
        if (c.of) {
          c.seenId = null;
          c.seenBy = [];
        }
        if (c.waiting) changed(w, c, me);
        else deliver(message, trimmed === DEMO_FAILING_TEXT);
      },
      async photo(photoId) {
        if (!readable(c, me)) return null;
        return c.messages.flatMap((m) => (m.deleted ? [] : (m.photos ?? []))).find((p) => p.id === photoId)?.uri ?? null;
      },
      retry(messageId) {
        if (shut()) return;
        const found = find(messageId);
        // A message already on its way is left alone, so two taps send it once.
        if (found?.status === "failed") deliver(found, false);
      },
      async edit(messageId, text, mentions) {
        const found = mine(messageId);
        if ("ok" in found) return found;
        Object.assign(found, { text, mentions, edited: true });
        changed(w, c, me);
        return { ok: true };
      },
      async remove(messageId) {
        if (shut()) return SHUT;
        const theirs = find(messageId);
        if (theirs && !theirs.deleted && theirs.senderId !== me && leads(c, me)) {
          Object.assign(theirs, { text: "", mentions: [], deleted: true, reactions: [], photos: [] });
          theirs.removedBy = REMOVED_BY[c.kind as SharedKind];
          changed(w, c, me);
          return { ok: true };
        }
        const found = mine(messageId);
        if ("ok" in found) return found;
        Object.assign(found, { text: "", mentions: [], deleted: true, reactions: [], photos: [] });
        if (c.seenId === found.id) c.seenId = null;
        changed(w, c, me);
        return { ok: true };
      },
      async react(messageId, emoji) {
        if (shut()) return SHUT;
        const found = find(messageId);
        if (!found || found.deleted) return { ok: false, message: "That message is gone." };
        const tally = found.reactions.find((r) => r.emoji === emoji);
        if (!tally) found.reactions.push({ emoji, by: [me] });
        else if (tally.by.includes(me)) tally.by = tally.by.filter((id) => id !== me);
        else tally.by.push(me);
        changed(w, c, me);
        return { ok: true };
      },
      markRead() {
        if (c.unread === 0 && c.firstUnreadId === null) return;
        c.unread = 0;
        c.firstUnreadId = null;
        changed(w, c, me);
      },
      typing() {},
      close() {
        closed = true;
        // A send on its way still lands; an answer that was coming does not.
        let cancelled = false;
        for (const timer of [...handle.timers]) {
          timer.cancel();
          if (timer.settles) timer.run();
          else cancelled = true;
        }
        if (cancelled && c.typing.length > 0) {
          c.typing = [];
          changed(w, c, me);
        }
        handle.timers.clear();
        c.open.delete(handle);
      },
      async resume() {
        closed = false;
        handle.shown = DEMO_PAGE;
        c.open.add(handle);
        handle.store.set(view(c, me, handle.shown));
        if (!w.conversations.includes(c) || !readable(c, me)) throw new ReadError("", { code: "no_rows" });
      },
    };
  }

  /** People signed out of this phone whose messages are locked on it. */
  const locked = new Set<string>();

  function stopTimers(me: string): void {
    for (const c of worlds.get(me)?.conversations ?? []) for (const handle of c.open) for (const timer of handle.timers) timer.cancel();
  }

  /** Deletes the phone's copy and its backup record; the stored backup stays, as on a real phone. */
  function forget(me: string): void {
    const b = backups.get(me);
    if (b) b.record = { ...NO_BACKUP_RECORD };
    stopTimers(me);
    worlds.delete(me);
    locked.delete(me);
  }

  return {
    async messagesEnabled() {
      return demoMessages.on;
    },
    async setUpMessages() {
      return { ok: true };
    },
    async conversations(viewer: Viewer) {
      const me = viewer.userId;
      return worldOf(me)
        .conversations.filter((c) => readable(c, me))
        .map((c) => row(c, me))
        .sort((a, b) => b.at.localeCompare(a.at));
    },
    async messageablePeople(viewer) {
      return messageable(viewer.userId)
        .map(person)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async startDirect(viewer, personId) {
      const me = viewer.userId;
      const w = worldOf(me);
      if (!messageable(me).includes(personId)) return { ok: false, message: "That person can’t be messaged." };
      const existing = w.conversations.find((c) => c.kind === "direct" && c.people[0] === personId);
      const conversation = existing ?? start(w, "direct", [personId], null);
      if (!existing) changed(w, conversation, me);
      return { ok: true, conversationId: conversation.id };
    },
    async startChat(viewer, personIds, name) {
      const me = viewer.userId;
      const w = worldOf(me);
      const allowed = messageable(me);
      const people = [...new Set(personIds)].filter((id) => id !== me);
      if (people.length === 0) return { ok: false, message: "Choose at least one person." };
      if (people.some((id) => !allowed.includes(id))) return { ok: false, message: "One of those people can’t be added." };
      const conversation = start(w, "chat", people, name.trim() || null);
      changed(w, conversation, me);
      return { ok: true, conversationId: conversation.id };
    },
    async groupChat(viewer, groupId) {
      const me = viewer.userId;
      const found = worldOf(me).conversations.find((c) => c.kind === "group" && c.of === groupId);
      return found && readable(found, me) ? found.id : null;
    },
    async teamChat(viewer, teamId) {
      const me = viewer.userId;
      const found = worldOf(me).conversations.find((c) => c.kind === "team" && c.of === teamId);
      return found && readable(found, me) ? found.id : null;
    },
    async eventChat(viewer, eventId) {
      const me = viewer.userId;
      const found = worldOf(me).conversations.find((c) => c.kind === "event" && c.of === eventId);
      return found && readable(found, me) ? found.id : null;
    },
    async openConversation(viewer, conversationId) {
      const me = viewer.userId;
      const w = worldOf(me);
      const conversation = w.conversations.find((c) => c.id === conversationId && readable(c, me));
      if (!conversation) throw new Error("No such conversation");
      return open(w, conversation, me);
    },
    async conversationMuted(viewer, conversationId) {
      return worldOf(viewer.userId).conversations.find((c) => c.id === conversationId)?.muted === true;
    },
    async muteConversation(viewer, conversationId, muted) {
      const conversation = worldOf(viewer.userId).conversations.find((c) => c.id === conversationId);
      if (!conversation) return { ok: false, message: "That conversation is gone." };
      conversation.muted = muted;
      return { ok: true };
    },
    async leaveChat(viewer, conversationId) {
      const me = viewer.userId;
      const w = worldOf(me);
      const conversation = w.conversations.find((c) => c.id === conversationId);
      if (!conversation) return { ok: false, message: "That chat is gone." };
      if (conversation.kind !== "chat") return { ok: false, message: "Only a chat can be left." };
      w.conversations = w.conversations.filter((c) => c !== conversation);
      for (const handle of conversation.open) for (const timer of handle.timers) timer.cancel();
      conversation.open.clear();
      for (const watcher of [...w.watchers]) watcher();
      return { ok: true };
    },
    watchMessages(viewer, onChange) {
      const w = worldOf(viewer.userId);
      w.watchers.add(onChange);
      return () => {
        w.watchers.delete(onChange);
      };
    },
    async forgetMessages(profileId) {
      forget(profileId);
    },
    // A person who never had Messages open here, such as one waiting for approval, has nothing on the phone.
    async signOutChoice(profileId) {
      return worlds.has(profileId) ? "lock" : "none";
    },
    async leaveMessages(profileId, how) {
      if (how === "delete") return forget(profileId);
      stopTimers(profileId);
      if (worlds.has(profileId)) locked.add(profileId);
    },
    async sweepMessages() {},
    async messagesLock(viewer) {
      return locked.has(viewer.userId) ? "locked" : "open";
    },
    // A simulator has no Face ID to pass, so the demo's prompt reads as canceled until Try again.
    async unlockMessages(viewer, tryAgain) {
      if (tryAgain) locked.delete(viewer.userId);
      return locked.has(viewer.userId) ? "locked" : "open";
    },
    async messagesNotices() {
      return { notice: null, warning: "none" };
    },
    async noticeShown() {},
    async dismissPasscodeWarning() {},
    async offerRestoreOnHome(viewer) {
      const { stored, record } = backupOf(viewer.userId);
      return demoMessages.on && stored !== null && !locked.has(viewer.userId) && !record.on && !record.decided && !record.notNowOnHome;
    },
    async dismissRestoreOnHome(viewer) {
      const b = backupOf(viewer.userId);
      b.record = { ...b.record, notNowOnHome: true };
    },
    async backupPrompt(viewer) {
      const b = backupOf(viewer.userId);
      return backupPrompt(b.record, b.stored ?? "none", new Date(now()));
    },
    async backupStatus(viewer) {
      const b = backupOf(viewer.userId);
      if (!b.record.on) return { state: "off", passkeys: 0, ...(b.stored ? { stored: b.stored } : {}) };
      return { state: now() < b.waitingUntil ? "waiting" : "on", passkeys: b.stored === "passkey" ? 1 : 0 };
    },
    async turnOnBackup(viewer, how, replacing) {
      const mine = backupOf(viewer.userId);
      if (mine.record.on) return { ok: false, why: "already", stored: now() >= mine.waitingUntil };
      const stored = unrestored(viewer.userId);
      if (stored && !(stored.fresh && replacing === stored.keyId)) return { ok: false, why: "stored", stored };
      if (how === "passkey" && demoBackup.passkey !== "works") {
        return demoBackup.passkey === "offline"
          ? { ok: false, why: "failed", message: "Couldn’t turn on backup. Check your connection and try again." }
          : { ok: false, why: demoBackup.passkey === "declined" ? "declined" : "needs_key" };
      }
      return sealed(viewer.userId, how);
    },
    async makeNewKey(viewer) {
      const how = backupOf(viewer.userId).stored === "passkey" ? "passkey" : "key";
      if (how === "passkey" && demoBackup.passkey !== "works") {
        return demoBackup.passkey === "offline"
          ? { ok: false, why: "failed", message: "Couldn’t make a new key. Check your connection and try again." }
          : { ok: false, why: demoBackup.passkey };
      }
      return sealed(viewer.userId, how);
    },
    async backupKey(viewer) {
      const b = backupOf(viewer.userId);
      return b.record.on ? { ok: true, key: DEMO_MESSAGES_KEY, stored: now() >= b.waitingUntil } : { ok: false, why: "unreadable" };
    },
    // The demo is never closed before it shows a key, so it has none to remember.
    async keySeen() {},
    async turnOffBackup(viewer) {
      const b = backupOf(viewer.userId);
      b.record = { ...b.record, on: false };
      b.stored = null;
      return { ok: true };
    },
    async dismissBackupOffer(viewer) {
      const b = backupOf(viewer.userId);
      const at = new Date(now()).toISOString();
      if (!b.record.offeredAt) b.record = { ...b.record, offeredAt: at };
      else if (!b.record.remindedAt) b.record = { ...b.record, remindedAt: at };
    },
    async startFresh(viewer) {
      const b = backupOf(viewer.userId);
      if (!b.record.on) b.record = { ...b.record, decided: true, fresh: true };
    },
    async restoreBackup(viewer, typed) {
      const key = readKey(typed);
      return key ? restored(viewer.userId, key) : { ok: false, why: "wrong_key" };
    },
    async restoreWithPasskey(viewer) {
      const { stored } = backupOf(viewer.userId);
      if (stored === "key") return { ok: false, why: "needs_key" };
      // Opening the backup asks the server for no passkey, so only the passkey itself can stop it.
      if (stored && demoBackup.passkey !== "works" && demoBackup.passkey !== "offline") return { ok: false, why: demoBackup.passkey };
      return restored(viewer.userId, DEMO_MESSAGES_KEY);
    },
    // Signing in with the demo's passkey gives no secret, so a stored backup is always restored from its page.
    async restoreAfterSignIn() {},
    async backupOnHere(viewer) {
      const { record, stored } = backupOf(viewer.userId);
      return locked.has(viewer.userId) && stored ? "locked" : record.on;
    },
    openBackupWith: async (viewer) => backupOf(viewer.userId).record.on,
    async exportMessages(viewer) {
      const me = viewer.userId;
      const sources = worldOf(me).conversations.filter((c) => readable(c, me)).map((c) => ({
        kind: c.kind,
        title: row(c, me).title,
        people: peopleIn(c, me),
        messages: c.messages.map((m) => ({
          sender: m.senderId,
          text: m.text,
          mentions: m.mentions,
          at: m.at,
          edited: m.edited,
          deleted: m.deleted || m.removedByChurch === true,
          sent: m.status === "sent",
          reactions: m.reactions,
        })),
        joinedLate: c.joinedLate === true,
        unopened: 0,
      }));
      const nameOf = (id: string) => (id === me ? "You" : person(id).name);
      return { ok: true, json: messagesExport(sources, nameOf, new Date(now()).toISOString()) };
    },
  };
}
