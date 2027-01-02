import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import * as MediaLibrary from "expo-media-library";
import { Alert, AppState, FlatList, Share, type AlertButton, type AppStateStatus } from "react-native";

import type { ChatMessage, ChatPerson, ConversationRow, ConversationView, OpenConversation } from "@/data/messages/types";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { DEFAULT_REACTIONS } from "@/shared/reactionUsage";
import { createStore } from "@/shared/store";

import { ARRIVING_MS } from "./backup/Page";
import { ChatDetails } from "./ChatDetails";
import { Conversation, JOINED_LATE_LINE, typingLine } from "./Conversation";
import { MessageActions } from "./MessageActions";
import { MessagesList } from "./MessagesList";
import { messagesAnswer } from "./messagesAnswer";
import { markMessagesChanged, resetMessagesState } from "./messagesState";
import { NewMessage } from "./NewMessage";
import { choosePhotos, discardPicked } from "./pickPhotos";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockFocused = true;
/** Runs what a screen does each time it comes back into view. */
const mockOnFocus = new Set<() => void>();

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return children ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`header ${children}`} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      ) : null;
    },
    View: () => null,
  });
  return {
    Stack: { Screen: () => null, Toolbar, SearchBar: () => null },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useFocusEffect: (run: () => void) => {
      const { useEffect } = jest.requireActual("react");
      useEffect(() => {
        mockOnFocus.add(run);
        const stop = mockFocused ? run() : undefined;
        return () => {
          mockOnFocus.delete(run);
          (stop as (() => void) | undefined)?.();
        };
      }, [run]);
    },
  };
});
jest.mock("./pickPhotos", () => ({ choosePhotos: jest.fn(), takePhoto: jest.fn(), discardPicked: jest.fn() }));
const mockItems = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItem: jest.fn((key: string) => mockItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockItems.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockItems.delete(key)),
}));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("expo-media-library", () => ({ requestPermissionsAsync: jest.fn(), Asset: { create: jest.fn() } }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => {
  const { View } = jest.requireActual("react-native");
  return { Icon: ({ name }: { name: string }) => <View testID={`icon-${name}`} /> };
});
jest.mock("@/ui/reactions/reactionUsage", () => ({
  reactionUsage: {
    held: () => null,
    heldSkinTone: () => null,
    load: async () => ["❤️", "👍", "😂", "🙏", "😮", "😢"],
    skinTone: async () => 0,
    record: jest.fn(async () => {}),
  },
}));
jest.mock("@/services", () => ({
  backend: {
    ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(),
    messagesEnabled: jest.fn(),
    setUpMessages: jest.fn(),
    conversations: jest.fn(),
    messageablePeople: jest.fn(),
    startDirect: jest.fn(),
    startChat: jest.fn(),
    leaveChat: jest.fn(),
    conversationMuted: jest.fn(async () => false),
    muteConversation: jest.fn(),
    backupPrompt: jest.fn(async () => "none"),
    dismissBackupOffer: jest.fn(async () => {}),
    turnOnBackup: jest.fn(),
  },
}));

const enabled = jest.mocked(backend.messagesEnabled);
const setUp = jest.mocked(backend.setUpMessages);
const conversations = jest.mocked(backend.conversations);
const messageable = jest.mocked(backend.messageablePeople);
const startDirect = jest.mocked(backend.startDirect);
const startChat = jest.mocked(backend.startChat);
const leaveChat = jest.mocked(backend.leaveChat);

const viewer: Viewer = {
  userId: "me",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
};
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };

const person = (id: string, name: string, deleted = false): ChatPerson => ({ id, name, firstName: name.split(" ")[0], photo: null, deleted });
const ann = person("ann", "Ann Lee");
const bo = person("bo", "Bo Reyes");

const row = (more: Partial<ConversationRow>): ConversationRow => ({
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  people: [ann],
  preview: "See you there",
  at: new Date().toISOString(),
  unread: 0,
  notJoinedFor: null,
  ...more,
});

const message = (id: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  senderId: "ann",
  mine: false,
  text: `text ${id}`,
  mentions: [],
  at: "2026-03-05T15:00:00Z",
  edited: false,
  deleted: false,
  removedByChurch: false,
  status: "sent",
  reactions: [],
  replyTo: null,
  photos: [],
  removedBy: null,
  ...more,
});

const view = (more: Partial<ConversationView> = {}): ConversationView => ({
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  name: null,
  people: [ann],
  former: [],
  seenBy: [],
  canRemoveOthers: false,
  closed: false,
  messages: [],
  hasOlder: false,
  firstUnreadId: null,
  joinedLate: false,
  waitingFor: null,
  notJoinedFor: null,
  seenId: null,
  typing: [],
  ...more,
});

function open(initial: ConversationView) {
  const store = createStore(initial);
  const conversation = {
    get: store.get,
    subscribe: store.subscribe,
    loadOlder: jest.fn(async () => {}),
    send: jest.fn(),
    retry: jest.fn(),
    edit: jest.fn(async () => ({ ok: true as const })),
    remove: jest.fn(async () => ({ ok: true as const })),
    react: jest.fn(async () => ({ ok: true as const })),
    markRead: jest.fn(),
    typing: jest.fn(),
    photo: jest.fn(async (id: string) => `file:///photos/${id}.jpg`),
    close: jest.fn(),
    resume: jest.fn(async () => {}),
  } satisfies OpenConversation;
  return { conversation, set: store.set };
}

const inGroup = (children: React.ReactNode) => <GroupContext.Provider value={{ viewer, group }}>{children}</GroupContext.Provider>;

let changes: ((state: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, "addEventListener").mockImplementation((_, run) => {
  changes.push(run as (state: AppStateStatus) => void);
  return { remove: () => (changes = changes.filter((c) => c !== run)) } as unknown as ReturnType<typeof AppState.addEventListener>;
});

beforeEach(() => {
  jest.clearAllMocks();
  resetMessagesState();
  mockItems.clear();
  enabled.mockResolvedValue(true);
  setUp.mockResolvedValue({ ok: true });
});

describe("the Messages list", () => {
  it("sets this phone up, then lists each conversation with its newest message and unread count", async () => {
    conversations.mockResolvedValue([row({ unread: 2 }), row({ id: "c2", kind: "chat", title: "Meal train", people: [ann, bo], preview: "Bo: I have Wednesday." })]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(1);
    expect(screen.getByText("See you there")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("Meal train")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("messages-row-c2"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c2");
  });

  it("shows a chat just started, and a count that went down, while another conversation has unread messages", async () => {
    conversations.mockResolvedValue([row({ unread: 2 }), row({ id: "c2", title: "Bo Reed", unread: 5 })]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("5")).toBeTruthy();
    conversations.mockResolvedValue([row({ id: "c3", kind: "chat", title: "Sunday setup" }), row({ unread: 2 }), row({ id: "c2", title: "Bo Reed", unread: 0 })]);
    await act(async () => markMessagesChanged());
    expect(screen.getByText("Sunday setup")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.queryByText("5")).toBeNull();
  });

  it("offers the backup before the list the first time, and Not now shows the list with no warning", async () => {
    jest.mocked(backend.backupPrompt).mockResolvedValueOnce("offer");
    conversations.mockResolvedValue([row({})]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Keep your messages if you get a new phone.")).toBeTruthy();
    expect(conversations).not.toHaveBeenCalled();
    // A page takes no taps for its first moment.
    await act(async () => new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50)));
    await fireEvent.press(screen.getByText("Not now"));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    expect(backend.dismissBackupOffer).toHaveBeenCalledWith(viewer);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes the offer away once Settings turned backup on, but never the page that says it is on", async () => {
    const refocus = () => act(async () => mockOnFocus.forEach((run) => run()));
    conversations.mockResolvedValue([row({})]);
    jest.mocked(backend.backupPrompt).mockResolvedValueOnce("offer");
    const first = await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Keep your messages if you get a new phone.")).toBeTruthy();
    await refocus();
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    await first.unmount();

    jest.mocked(backend.backupPrompt).mockResolvedValueOnce("offer");
    jest.mocked(backend.turnOnBackup).mockResolvedValue({ ok: true, key: "ABCDEFGHJKMNPQRSTVWXYZ23", stored: true });
    await render(inGroup(<MessagesList />));
    const turnOn = await screen.findByText("Turn on backup");
    await act(async () => new Promise((resolve) => setTimeout(resolve, ARRIVING_MS + 50)));
    await fireEvent.press(turnOn);
    await refocus();
    expect(screen.getByText("Backup is on.")).toBeTruthy();
  });

  it("doesn't set this phone up while the tab is mounted but not yet shown", async () => {
    mockFocused = false;
    try {
      await render(inGroup(<MessagesList />));
      expect(await screen.findByLabelText(/loading/i)).toBeTruthy();
      expect(setUp).not.toHaveBeenCalled();
    } finally {
      mockFocused = true;
    }
  });

  it("says whose phone a conversation waits on while this phone isn't in it", async () => {
    conversations.mockResolvedValue([row({ preview: null, notJoinedFor: "Ann" })]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Messages will appear when Ann is next in the app")).toBeTruthy();
  });

  it("offers New message when there are no conversations", async () => {
    conversations.mockResolvedValue([]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    await fireEvent.press(screen.getByText("New message"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/new");
  });

  it("reads no conversations when this phone couldn't be set up, and tries again on request", async () => {
    setUp.mockResolvedValueOnce({ ok: false, message: "Couldn’t set up Messages on this phone." });
    conversations.mockResolvedValue([]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Couldn’t set up Messages on this phone.")).toBeTruthy();
    expect(conversations).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(2);
  });

  it("sets nothing up and shows no error before the church's setting is known, nor once it is off", async () => {
    let answer: (on: boolean) => void = () => {};
    enabled.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render(inGroup(<MessagesList />));
    expect(screen.getByLabelText(/loading/i)).toBeTruthy();
    expect(setUp).not.toHaveBeenCalled();
    await act(async () => answer(false));
    expect(setUp).not.toHaveBeenCalled();
    expect(conversations).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sets this phone up when the setting can't be read, and Try again asks for it first", async () => {
    enabled.mockRejectedValueOnce(new Error("offline"));
    setUp.mockResolvedValueOnce({ ok: false, message: "Couldn’t set up Messages on this phone." });
    conversations.mockResolvedValue([]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Couldn’t set up Messages on this phone.")).toBeTruthy();
    let answer: (on: boolean) => void = () => {};
    enabled.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await fireEvent.press(screen.getByText("Try again"));
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(setUp).toHaveBeenCalledTimes(1);
    await act(async () => answer(true));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(2);
  });

  it("sets nothing up when the setting can't be read and the phone remembers Messages is off", async () => {
    mockItems.set("two42.messagesOff", viewer.userId);
    enabled.mockRejectedValue(new Error("offline"));
    await render(inGroup(<MessagesList />));
    await act(async () => {});
    expect(enabled).toHaveBeenCalled();
    expect(setUp).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays set up while the setting is read again as the app comes back to the front", async () => {
    conversations.mockResolvedValue([row({})]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    enabled.mockReturnValue(new Promise(() => {}));
    await act(async () => changes.forEach((run) => run("active")));
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Ann Lee")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(1);
  });
});

describe("a conversation", () => {
  it.each(["direct", "chat", "group", "team"] as const)("says once, at the top of a %s conversation, that messages are end-to-end encrypted", async (kind) => {
    const { conversation } = open(view({ kind, messages: [message("m1"), message("m2")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getAllByText("Messages are end-to-end encrypted")).toHaveLength(1);
    const line = within(screen.getByTestId("conversation-encrypted"));
    expect(line.getByText("Messages are end-to-end encrypted")).toBeTruthy();
    expect(line.getByTestId("icon-lock")).toBeTruthy();
    expect(screen.queryByText(/OpenMLS/)).toBeNull();
    expect(screen.queryByText("Messages before you joined aren’t shown")).toBeNull();
  });

  it("keeps the encrypted line back until the oldest messages are on screen", async () => {
    const { conversation } = open(view({ messages: [message("m1")], hasOlder: true }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByText("Messages are end-to-end encrypted")).toBeNull();
  });

  it.each(["direct", "chat"] as const)("says under the encrypted line of a %s conversation joined late that earlier messages aren't shown", async (kind) => {
    const { conversation } = open(view({ kind, messages: [message("m1")], joinedLate: true }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    const lines = screen.getAllByText(/end-to-end encrypted|before you joined/);
    expect(lines.map((line) => line.props.children)).toEqual([
      "Messages are end-to-end encrypted",
      "Messages before you joined aren’t shown",
    ]);
  });

  it("says whose phone it waits on while this phone isn't in the conversation", async () => {
    const { conversation } = open(view({ notJoinedFor: "Ann" }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Messages will appear when Ann is next in the app")).toBeTruthy();
  });

  it("shows Sending…, the wait for the other phone, and Seen under the viewer's own messages", async () => {
    const { conversation } = open(
      view({
        waitingFor: "Ann",
        seenId: "m1",
        messages: [
          message("m1", { mine: true, senderId: "me" }),
          message("m2", { mine: true, senderId: "me", status: "sending" }),
          message("m3", { mine: true, senderId: "me", status: "waiting" }),
        ],
      }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(screen.getByText("Waiting for Ann to open Messages")).toBeTruthy();
    expect(screen.getAllByText("Seen")).toHaveLength(1);
  });

  it("sends a failed message again once per tap on Not sent", async () => {
    const { conversation, set } = open(view({ messages: [message("m1", { mine: true, senderId: "me", status: "failed" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByText("Not sent. Tap to try again"));
    await fireEvent.press(screen.getByText("Not sent. Tap to try again"));
    expect(conversation.retry).toHaveBeenCalledTimes(1);
    expect(conversation.retry).toHaveBeenCalledWith("m1");

    await act(async () => set(view({ messages: [message("m1", { mine: true, senderId: "me", status: "sending" })] })));
    await act(async () => set(view({ messages: [message("m1", { mine: true, senderId: "me", status: "failed" })] })));
    await fireEvent.press(screen.getByText("Not sent. Tap to try again"));
    expect(conversation.retry).toHaveBeenCalledTimes(2);
  });

  it("names a sender whose account is gone Deleted member, in a chat", async () => {
    const { conversation } = open(view({ kind: "chat", title: "Meal train", name: "Meal train", people: [ann], messages: [message("m1", { senderId: "gone" }), message("m2")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Deleted member")).toBeTruthy();
    expect(screen.getByText("Ann Lee")).toBeTruthy();
  });

  it("shows a deleted message as Message deleted and an edited one as Edited", async () => {
    const { conversation } = open(view({ messages: [message("m1", { deleted: true, text: "" }), message("m2", { edited: true })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Message deleted")).toBeTruthy();
    expect(screen.getByText("Edited")).toBeTruthy();
  });

  it("shows a message a church admin removed as Removed by the church, with no reactions, no Edited and no hint to press and hold", async () => {
    const removed = message("m1", { removedByChurch: true, text: "", edited: true, reactions: [{ emoji: "👍", count: 1, mine: false, names: ["Ann Lee"] }] });
    const { conversation } = open(view({ messages: [removed, message("m2")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Removed by the church")).toBeTruthy();
    expect(screen.queryByText("Edited")).toBeNull();
    expect(screen.queryByTestId("message-reaction-m1-👍")).toBeNull();
    const bubble = screen.getByTestId("message-bubble-m1");
    expect(bubble.props.accessibilityLabel).toContain("Removed by the church");
    expect(bubble.props.accessibilityHint).toBeUndefined();
  });

  it("sends what is typed with the people it mentions, and tells the others the viewer is typing", async () => {
    const { conversation } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByTestId("composer-send").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByTestId("composer-input"), "Thanks @Ann Lee ");
    expect(conversation.typing).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("composer-send"));
    expect(conversation.send).toHaveBeenCalledWith("Thanks @Ann Lee", ["ann"], { photos: [] });
  });

  it("offers the conversation's people for an open @ and puts the chosen name in the text", async () => {
    const { conversation } = open(view({ kind: "chat", title: "Meal train", people: [ann, bo], messages: [] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.changeText(screen.getByTestId("composer-input"), "@bo");
    await fireEvent.press(screen.getByLabelText("Mention Bo Reyes"));
    expect(screen.getByTestId("composer-input").props.value).toBe("@Bo Reyes ");
  });

  it("marks the conversation read when it opens at its end, and again when a message arrives", async () => {
    const { conversation, set } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(conversation.markRead).toHaveBeenCalled();
    conversation.markRead.mockClear();
    await act(async () => set(view({ messages: [message("m1"), message("m2")] })));
    expect(conversation.markRead).toHaveBeenCalledTimes(1);
  });

  it("marks nothing read in one opened again until it has caught up, then puts the line above what is new", async () => {
    const scroll = jest.spyOn(FlatList.prototype, "scrollToIndex").mockImplementation(() => {});
    const { conversation, set } = open(view({ messages: [message("m1")], catchingUp: true }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("conversation-list"), "layout", { nativeEvent: { layout: { height: 600 } } });
    const all = [message("m1"), ...Array.from({ length: 20 }, (_, i) => message(`n${i}`))];
    await act(async () => set(view({ messages: all, firstUnreadId: "n0", catchingUp: true })));
    expect(conversation.markRead).not.toHaveBeenCalled();
    expect(screen.queryByTestId("conversation-new")).toBeNull();
    await act(async () => set(view({ messages: all, firstUnreadId: "n0", catchingUp: false })));
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ index: 20 }));
    expect(conversation.markRead).not.toHaveBeenCalled();
    await fireEvent.scroll(screen.getByTestId("conversation-list"), { nativeEvent: { contentOffset: { y: 0 } } });
    expect(conversation.markRead).toHaveBeenCalledTimes(1);
    scroll.mockRestore();
  });

  it("marks one opened again read once it has caught up with nothing new", async () => {
    const { conversation, set } = open(view({ messages: [message("m1")], catchingUp: true }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(conversation.markRead).not.toHaveBeenCalled();
    await act(async () => set(view({ messages: [message("m1")], catchingUp: false })));
    expect(conversation.markRead).toHaveBeenCalled();
  });

  it("opens the reactions on press and hold, and edits the viewer's own message through the text box", async () => {
    const { conversation } = open(view({ messages: [message("m1", { mine: true, senderId: "me", text: "See you at six" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    expect(screen.getByTestId("message-actions")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("message-edit"));
    expect(screen.getByText("Editing message")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("composer-input"), "See you at seven");
    await fireEvent.press(screen.getByTestId("composer-send"));
    expect(conversation.edit).toHaveBeenCalledWith("m1", "See you at seven", []);
    expect(conversation.send).not.toHaveBeenCalled();
  });

  it("words Typing… by who is typing", () => {
    expect(typingLine({ kind: "direct", typing: [] })).toBeNull();
    expect(typingLine({ kind: "direct", typing: ["Ann"] })).toBe("Typing…");
    expect(typingLine({ kind: "chat", typing: ["Ann"] })).toBe("Ann is typing…");
    expect(typingLine({ kind: "chat", typing: ["Ann", "Bo"] })).toBe("Ann and Bo are typing…");
  });
});

/** Presses the alert button with this text, from the newest alert shown. */
function pressAlert(alert: jest.SpyInstance, text: string) {
  const buttons = alert.mock.calls[alert.mock.calls.length - 1][2] as AlertButton[];
  buttons.find((button) => button.text === text)!.onPress!();
}

describe("a group's chat and a team's chat", () => {
  const cat = person("cat", "Cat Moss");
  const mine = message("m2", { mine: true, senderId: "me", text: "I can bring fruit." });

  it("lists it under its own title with the chat picture", async () => {
    conversations.mockResolvedValue([
      row({ id: "g1", kind: "group", title: "Thursday Group", people: [ann, bo] }),
      row({ id: "t1", kind: "team", title: "Hospitality · Thursday Group", people: [ann] }),
    ]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Thursday Group")).toBeTruthy();
    expect(screen.getByText("Hospitality · Thursday Group")).toBeTruthy();
  });

  it.each(["group", "team"] as const)("says in one line, to someone who joined a %s's chat late, that earlier messages aren't shown and chats are encrypted", async (kind) => {
    const { conversation } = open(view({ kind, title: "Thursday Group", people: [ann, bo], joinedLate: true, messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    const line = within(screen.getByTestId("conversation-joined-late"));
    expect(line.getByText("Messages before you joined aren’t shown. Chats are end-to-end encrypted.")).toBeTruthy();
    expect(line.getByTestId("icon-lock")).toBeTruthy();
    expect(screen.queryByText(/OpenMLS/)).toBeNull();
    expect(screen.queryByText("Messages are end-to-end encrypted")).toBeNull();
  });

  it("names each sender, a former member included", async () => {
    const { conversation } = open(
      view({ kind: "team", people: [ann], former: [cat], messages: [message("m1"), message("m2", { senderId: "cat" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Ann Lee")).toBeTruthy();
    expect(screen.getByText("Cat Moss")).toBeTruthy();
  });

  it("shows no Seen until someone has read the viewer's latest message", async () => {
    const { conversation } = open(view({ kind: "group", people: [ann, bo], messages: [message("m1"), mine] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByText("Seen")).toBeNull();
  });

  it("shows Seen under the viewer's latest message, and who has seen it on a tap", async () => {
    const { conversation } = open(
      view({ kind: "group", people: [ann, bo], seenId: "m2", seenBy: [ann, bo], messages: [message("m1"), mine] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByTestId("seen-by")).toBeNull();
    await fireEvent.press(screen.getByTestId("message-seen-m2"));
    const sheet = within(screen.getByTestId("seen-by"));
    expect(sheet.getByText("Seen by")).toBeTruthy();
    expect(sheet.getByText("Ann Lee")).toBeTruthy();
    expect(sheet.getByText("Bo Reyes")).toBeTruthy();
  });

  it("says who removed a message a leader or a team lead removed", async () => {
    const { conversation } = open(
      view({
        kind: "group",
        people: [ann, bo],
        messages: [
          message("m1", { deleted: true, text: "", removedBy: "leader" }),
          message("m2", { deleted: true, text: "", removedBy: "teamLead" }),
          message("m3", { deleted: true, text: "" }),
        ],
      }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Removed by a leader")).toBeTruthy();
    expect(screen.getByText("Removed by a team lead")).toBeTruthy();
    expect(screen.getByText("Message deleted")).toBeTruthy();
  });

  it("lets a leader remove someone else's message, only after the alert is confirmed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const { conversation } = open(view({ kind: "group", people: [ann, bo], canRemoveOthers: true, messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    await fireEvent.press(screen.getByTestId("message-remove"));
    expect(conversation.remove).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe("Remove this message?");
    await act(async () => buttons!.find((button) => button.text === "Remove")!.onPress!());
    expect(conversation.remove).toHaveBeenCalledWith("m1");
  });

  it("offers no Remove message to a member, nor to a leader on their own message", async () => {
    const member = open(view({ kind: "group", people: [ann, bo], messages: [message("m1")] }));
    const shown = await render(<Conversation viewer={viewer} conversation={member.conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    expect(screen.queryByTestId("message-remove")).toBeNull();
    await act(async () => shown.unmount());

    const leader = open(view({ kind: "group", people: [ann, bo], canRemoveOthers: true, messages: [mine] }));
    await render(<Conversation viewer={viewer} conversation={leader.conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m2"), "longPress");
    expect(screen.getByTestId("message-delete")).toBeTruthy();
    expect(screen.queryByTestId("message-remove")).toBeNull();
  });

  it("titles its people Group members or Team members, and has no Leave chat", async () => {
    const group = open(view({ kind: "group", title: "Thursday Group", people: [ann, bo] }));
    const shown = await render(<ChatDetails viewer={viewer} conversation={group.conversation} onLeft={jest.fn()} />);
    expect(screen.getByText("GROUP MEMBERS")).toBeTruthy();
    expect(screen.queryByTestId("details-leave")).toBeNull();
    await act(async () => shown.unmount());
    const team = open(view({ kind: "team", title: "Hospitality · Thursday Group", people: [ann] }));
    await render(<ChatDetails viewer={viewer} conversation={team.conversation} onLeft={jest.fn()} />);
    expect(screen.getByText("TEAM MEMBERS")).toBeTruthy();
    expect(screen.queryByTestId("details-leave")).toBeNull();
  });
});

describe("an event's chat", () => {
  const mine = message("m2", { mine: true, senderId: "me", text: "I can bring fruit." });
  const closed = (more: Partial<ConversationView> = {}) => open(view({ kind: "event", people: [ann, bo], closed: true, messages: [message("m1"), mine], ...more }));

  it("says in place of the composer that it closed, over any other line about it", async () => {
    await render(<Conversation viewer={viewer} conversation={closed({ messages: [] }).conversation} />);
    expect(screen.getByText("This chat closed 7 days after the event. You can still read it.")).toBeTruthy();
    expect(screen.queryByTestId("composer-input")).toBeNull();
    expect(screen.queryByText(/Messages will appear/)).toBeNull();
  });

  it("leaves only Report and Block once it has closed, for a host too", async () => {
    const { conversation } = closed({
      messages: [message("m1", { reactions: [{ emoji: "👍", count: 1, mine: false, names: ["Bo"] }] }), mine, message("m3", { mine: true, senderId: "me", status: "failed" })],
    });
    await render(
      <Conversation
        viewer={viewer}
        conversation={conversation}
        safety={{ blocked: new Set(), onReport: jest.fn(), onToggleBlock: jest.fn() }}
      />,
    );
    await fireEvent.press(screen.getByTestId("message-reaction-m1-👍"));
    expect(conversation.react).not.toHaveBeenCalled();
    expect(screen.queryByTestId("message-retry-m3")).toBeNull();
    expect(screen.getByText("Not sent")).toBeTruthy();
    // The viewer's own message has nothing left to do, so its menu doesn't open.
    await fireEvent(screen.getByTestId("message-bubble-m2"), "longPress");
    expect(screen.queryByTestId("message-actions")).toBeNull();

    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    expect(screen.getByTestId("message-report")).toBeTruthy();
    expect(screen.getByTestId("message-block")).toBeTruthy();
    for (const id of ["message-reply", "message-edit", "message-delete", "message-remove"]) expect(screen.queryByTestId(id)).toBeNull();
  });

  it("says so in a reply's conversation too, with no composer", async () => {
    await render(<Conversation viewer={viewer} conversation={closed({ messages: [message("m1"), { ...mine, replyTo: "m1" }] }).conversation} />);
    await fireEvent.press(screen.getByTestId("message-replies"));
    expect(screen.getByTestId("reply-notice")).toBeTruthy();
    expect(screen.queryByTestId("reply-composer-input")).toBeNull();
  });

  it("shows a host's removal, and the lines at the top that a group's chat has", async () => {
    const gone = message("m1", { deleted: true, text: "", removedBy: "host" });
    const early = await render(<Conversation viewer={viewer} conversation={open(view({ kind: "event", people: [ann], messages: [gone] })).conversation} />);
    expect(screen.getByText("Removed by a host")).toBeTruthy();
    expect(screen.getByText("Messages are end-to-end encrypted")).toBeTruthy();
    await act(async () => early.unmount());
    await render(<Conversation viewer={viewer} conversation={open(view({ kind: "event", people: [ann], joinedLate: true, messages: [message("m1")] })).conversation} />);
    expect(screen.getByText(JOINED_LATE_LINE)).toBeTruthy();
    expect(screen.queryByText("Messages are end-to-end encrypted")).toBeNull();
  });

  it("titles its people People in this chat, and has no Leave chat", async () => {
    await render(<ChatDetails viewer={viewer} conversation={open(view({ kind: "event", people: [ann, bo] })).conversation} onLeft={jest.fn()} />);
    expect(screen.getByText("PEOPLE IN THIS CHAT")).toBeTruthy();
    expect(screen.queryByTestId("details-leave")).toBeNull();
    expect(await screen.findByTestId("details-mute")).toBeTruthy();
  });
});

describe("photos in a conversation", () => {
  const photo = { id: "p1", w: 2048, h: 1536 };

  it("adds up to 4 chosen photos to the composer, removes one, and sends the rest with the text", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const picked = (n: number) => Array.from({ length: n }, (_, i) => ({ uri: `file:///picked-${i}.jpg`, w: 2048, h: 1536 }));
    jest.mocked(choosePhotos).mockResolvedValueOnce({ photos: picked(3), tooLarge: 0 }).mockResolvedValueOnce({ photos: picked(2), tooLarge: 0 });
    const { conversation } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByTestId("composer-photo"));
    await act(async () => pressAlert(alert, "Choose photos"));
    expect(choosePhotos).toHaveBeenLastCalledWith(4);
    expect(screen.getAllByLabelText(/^Remove photo/)).toHaveLength(3);
    await fireEvent.press(screen.getByTestId("composer-photo"));
    await act(async () => pressAlert(alert, "Choose photos"));
    expect(choosePhotos).toHaveBeenLastCalledWith(1);
    // Never more than 4, and the button is off once there are 4.
    expect(screen.getAllByLabelText(/^Remove photo/)).toHaveLength(4);
    expect(screen.getByTestId("composer-photo").props.accessibilityState).toMatchObject({ disabled: true });
    // A prepared copy that doesn't fit, or is removed, is deleted; the ones sent are not.
    expect(discardPicked).toHaveBeenCalledWith([picked(2)[1]]);
    await fireEvent.press(screen.getByLabelText("Remove photo 1"));
    expect(discardPicked).toHaveBeenLastCalledWith([picked(3)[0]]);
    await fireEvent.press(screen.getByTestId("composer-send"));
    expect(conversation.send).toHaveBeenCalledWith("", [], { photos: [picked(3)[1], picked(3)[2], picked(2)[0]] });
    alert.mockRestore();
  });

  it("says when a photo is too large to send", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(choosePhotos).mockResolvedValueOnce({ photos: [], tooLarge: 1 });
    const { conversation } = open(view());
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByTestId("composer-photo"));
    await act(async () => pressAlert(alert, "Choose photos"));
    expect(alert).toHaveBeenLastCalledWith("A photo is too large to send", "Choose a different photo.");
    alert.mockRestore();
  });

  it("keeps the photos that could be added and says when one couldn't", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(choosePhotos).mockResolvedValueOnce({ photos: [{ uri: "file:///picked-0.jpg", w: 2048, h: 1536 }], tooLarge: 0, failed: 1 });
    const { conversation } = open(view());
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByTestId("composer-photo"));
    await act(async () => pressAlert(alert, "Choose photos"));
    expect(screen.getAllByLabelText(/^Remove photo/)).toHaveLength(1);
    expect(alert).toHaveBeenLastCalledWith("A photo couldn’t be added", "Try again, or choose a different photo.");
    alert.mockRestore();
  });

  it("shows a message's photo, opens it full size, and saves it with add-only access or shares it", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    jest.mocked(MediaLibrary.requestPermissionsAsync).mockResolvedValue({ granted: true } as never);
    const { conversation } = open(view({ messages: [message("m1", { text: "", photos: [photo] })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    const tile = await screen.findByTestId("message-photo-p1");
    expect(conversation.photo).toHaveBeenCalledWith("p1");
    await fireEvent.press(tile);
    expect(screen.getByTestId("photo-viewer")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("photo-save"));
    expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledWith(true);
    expect(MediaLibrary.Asset.create).toHaveBeenCalledWith("file:///photos/p1.jpg");
    expect(alert).toHaveBeenCalledWith("Saved", "The photo is in your library.");
    await fireEvent.press(screen.getByTestId("photo-share"));
    expect(share).toHaveBeenCalledWith({ url: "file:///photos/p1.jpg" });
    alert.mockRestore();
    share.mockRestore();
  });

  it("explains how to allow saving when Photos access is refused", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(MediaLibrary.requestPermissionsAsync).mockResolvedValue({ granted: false } as never);
    const { conversation } = open(view({ messages: [message("m1", { photos: [photo] })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(await screen.findByTestId("message-photo-p1"));
    await fireEvent.press(screen.getByTestId("photo-save"));
    expect(MediaLibrary.Asset.create).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][0]).toBe("Allow two42 to add photos");
    alert.mockRestore();
  });

  it("names the photos and the time for VoiceOver", async () => {
    const { conversation } = open(view({ messages: [message("m1", { text: "Dinner", photos: [photo, { ...photo, id: "p2" }] })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByLabelText("Ann Lee, 2 photos, Dinner, 9:00 AM")).toBeTruthy();
  });
});

describe("replies in a conversation", () => {
  const original = message("q", { text: "Who can take Tuesday?" });

  it("joins a reply that follows its original with the line, and shows N replies on the original", async () => {
    const { conversation } = open(view({ messages: [original, message("r1", { mine: true, senderId: "me", text: "I can", replyTo: "q" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByTestId("message-reply-copy")).toBeNull();
    expect(screen.getByText("1 reply")).toBeTruthy();
    expect(screen.getByLabelText("You, replying to Ann Lee, I can, 9:00 AM")).toBeTruthy();
  });

  it("puts a faint copy of the original above a reply when other messages came between, and opens that conversation from it", async () => {
    const { conversation } = open(
      view({ messages: [original, message("x", { text: "Anyone?" }), message("r1", { mine: true, senderId: "me", text: "I can", replyTo: "q" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByLabelText("Reply to Ann Lee: Who can take Tuesday?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("message-reply-copy"));
    const focused = within(screen.getByTestId("reply-thread"));
    expect(focused.getByText("Who can take Tuesday?")).toBeTruthy();
    expect(focused.getByText("I can")).toBeTruthy();
    expect(focused.queryByText("Anyone?")).toBeNull();
    await fireEvent.press(screen.getByTestId("reply-thread-close"));
    expect(screen.queryByTestId("reply-thread")).toBeNull();
  });

  it("shows Removed by the church in the faint copy of an original a church admin removed, and no photos or photo count on the original", async () => {
    const removed = message("q", { removedByChurch: true, text: "", photos: [{ id: "p1", w: 2048, h: 1536 }] });
    const { conversation } = open(
      view({ messages: [removed, message("x", { text: "Anyone?" }), message("r1", { mine: true, senderId: "me", text: "I can", replyTo: "q" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByLabelText("Reply to Ann Lee: Removed by the church")).toBeTruthy();
    expect(screen.getByLabelText("Ann Lee, Removed by the church, 9:00 AM")).toBeTruthy();
    expect(screen.queryByTestId("message-photo-p1")).toBeNull();
  });

  it("offers no reply to a message a church admin removed, from press and hold or from its conversation", async () => {
    const removed = message("q", { removedByChurch: true, text: "" });
    const { conversation } = open(
      view({ messages: [removed, message("x", { text: "Anyone?" }), message("r1", { mine: true, senderId: "me", text: "I can", replyTo: "q" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-q"), "longPress");
    expect(screen.getByTestId("message-reply").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByTestId("message-actions-close"));
    await fireEvent.press(screen.getByTestId("message-reply-copy"));
    expect(screen.getByTestId("reply-closed")).toBeTruthy();
    expect(screen.queryByTestId("reply-composer-input")).toBeNull();
    expect(conversation.send).not.toHaveBeenCalled();
  });

  it("replies from press and hold, in the conversation shown over the chat", async () => {
    const { conversation } = open(view({ messages: [original] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-q"), "longPress");
    let menu = screen.getByTestId("message-actions").parent;
    while (menu && !menu.props.onDismiss) menu = menu.parent;
    const dismissed: () => void = menu?.props.onDismiss;
    await fireEvent.press(screen.getByTestId("message-reply"));
    // On iOS the thread waits until the menu has finished closing.
    expect(screen.queryByTestId("reply-thread")).toBeNull();
    await act(async () => dismissed());
    expect(screen.getByText("Replying to Ann Lee")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("reply-composer-input"), "I can");
    await fireEvent.press(screen.getByTestId("reply-composer-send"));
    expect(conversation.send).toHaveBeenCalledWith("I can", [], { replyTo: "q", photos: [] });
  });

  it("opens press and hold and full-size photos from inside the conversation shown over the chat", async () => {
    const { conversation } = open(
      view({
        messages: [original, message("x", { text: "Anyone?" }), message("r1", { text: "I can", replyTo: "q", photos: [{ id: "p1", w: 2048, h: 1536 }] })],
      }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByTestId("message-reply-copy"));
    // iOS presents one modal from a screen at a time: a sheet opened over the thread must sit inside its modal.
    let threadModal = screen.getByTestId("reply-thread").parent;
    while (threadModal && threadModal.type !== "Modal") threadModal = threadModal.parent;
    expect(threadModal).toBeTruthy();
    const inThread = within(threadModal!);
    await fireEvent(inThread.getByTestId("message-bubble-r1"), "longPress");
    expect(inThread.getByTestId("message-actions")).toBeTruthy();
    await fireEvent.press(inThread.getByTestId("message-actions-close"));
    await fireEvent.press(await inThread.findByTestId("message-photo-p1"));
    expect(inThread.getByTestId("photo-viewer")).toBeTruthy();
  });

  it("keeps the newest reply in view above the composer, and lets a drag close the keyboard", async () => {
    const { conversation } = open(view({ messages: [original, message("r1", { text: "I can", replyTo: "q" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByText("1 reply"));
    const scroll = screen.getByTestId("reply-thread");
    expect(scroll.props.keyboardDismissMode).toBe("interactive");
    expect(typeof scroll.props.onContentSizeChange).toBe("function");
    await fireEvent(scroll, "contentSizeChange", 390, 2000);
    expect(screen.getByTestId("reply-thread")).toBeTruthy();
  });

  it("sends a failed reply again from the conversation shown over the chat", async () => {
    const { conversation } = open(
      view({ messages: [original, message("r1", { mine: true, senderId: "me", text: "I can", replyTo: "q", status: "failed" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByText("1 reply"));
    await fireEvent.press(within(screen.getByTestId("reply-thread")).getByTestId("message-retry-r1"));
    expect(conversation.retry).toHaveBeenCalledWith("r1");
  });

  it("opens the conversation when a message is swiped right past the reply point", async () => {
    const { conversation } = open(view({ messages: [original] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    const pan = screen.getAllByTestId("gesture-detector")[0].props.gesture;
    await act(async () => {
      pan.onUpdate({ translationX: 30 });
      pan.onFinalize({});
    });
    expect(screen.queryByTestId("reply-thread")).toBeNull();
    await act(async () => {
      pan.onUpdate({ translationX: 90 });
      pan.onFinalize({});
    });
    expect(screen.getByTestId("reply-thread")).toBeTruthy();
  });
});

describe("times in a conversation", () => {
  afterEach(() => {
    (globalThis as { __reduceMotion?: boolean }).__reduceMotion = false;
  });

  it("has every message's time ready down the right edge for a swipe left", async () => {
    const { conversation } = open(view({ messages: [message("m1"), message("m2", { at: "2026-03-05T15:05:00Z" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getAllByTestId("gesture-detector")[0].props.gesture.enabled).toBe(true);
    expect(screen.getByText("9:05 AM", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId("message-time")).toBeNull();
  });

  it("shows a message's time on a tap instead, with Reduce Motion on", async () => {
    (globalThis as { __reduceMotion?: boolean }).__reduceMotion = true;
    const { conversation } = open(view({ messages: [message("m1"), message("m2", { at: "2026-03-05T15:05:00Z" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getAllByTestId("gesture-detector")[0].props.gesture.enabled).toBe(false);
    await fireEvent.press(screen.getByTestId("message-bubble-m2"));
    expect(screen.getByTestId("message-time").props.children).toBe("9:05 AM");
    await fireEvent.press(screen.getByTestId("message-bubble-m2"));
    expect(screen.queryByTestId("message-time")).toBeNull();
  });
});

describe("press and hold on a message", () => {
  const actions = (held: ChatMessage, handlers: Partial<Parameters<typeof MessageActions>[0]> = {}) => (
    <MessageActions
      message={held}
      viewerId="me"
      busy={false}
      onReact={jest.fn(async () => ({ ok: true as const }))}
      onReply={jest.fn()}
      onEdit={jest.fn()}
      onDelete={jest.fn()}
      onClose={jest.fn()}
      {...handlers}
    />
  );

  it("shows six quick reactions and + for any emoji", async () => {
    const onReact = jest.fn(async () => ({ ok: true as const }));
    await render(actions(message("m1"), { onReact }));
    for (const emoji of DEFAULT_REACTIONS) expect(await screen.findByTestId(`reaction-${emoji}`)).toBeTruthy();
    expect(screen.getByLabelText(/emoji/i)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("reaction-👍"));
    expect(onReact).toHaveBeenCalledWith("👍");
  });

  it("offers Edit and Delete on the viewer's own message only", async () => {
    await render(actions(message("m1")));
    expect(screen.queryByTestId("message-edit")).toBeNull();
    expect(screen.queryByTestId("message-delete")).toBeNull();
  });

  it("deletes the viewer's own message only after the alert is confirmed", async () => {
    const onDelete = jest.fn();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await render(actions(message("m1", { mine: true, senderId: "me" }), { onDelete }));
    await fireEvent.press(screen.getByTestId("message-delete"));
    expect(onDelete).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2]!;
    buttons.find((button) => button.text === "Delete")!.onPress!();
    expect(onDelete).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
});

describe("New message", () => {
  beforeEach(() => messageable.mockResolvedValue([ann, bo]));

  it("reads nobody until the church's setting is known, nor once it is off", async () => {
    let answer: (on: boolean) => void = () => {};
    enabled.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render(inGroup(<NewMessage />));
    await waitFor(() => expect(screen.getByLabelText("Loading people")).toBeTruthy());
    await act(async () => answer(false));
    expect(messageable).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Loading people")).toBeTruthy();
  });

  it("asks again when opened after a failed read, and reads nobody until that answer", async () => {
    messagesAnswer.set({ viewerId: viewer.userId, on: null, phase: "failed" });
    let answer: (on: boolean) => void = () => {};
    enabled.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await render(inGroup(<NewMessage />));
    expect(enabled).toHaveBeenCalledTimes(1);
    expect(messageable).not.toHaveBeenCalled();
    await act(async () => answer(true));
    expect(messageable).toHaveBeenCalledTimes(1);
  });

  it("keeps its list of people while the setting is asked again on the return to the app", async () => {
    await render(inGroup(<NewMessage />));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    enabled.mockReturnValue(new Promise(() => {}));
    await act(async () => changes.forEach((run) => run("active")));
    expect(enabled).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Ann Lee")).toBeTruthy();
    expect(screen.queryByLabelText("Loading people")).toBeNull();
  });

  it("starts a direct message with the one person chosen", async () => {
    startDirect.mockResolvedValue({ ok: true, conversationId: "c9" });
    await render(inGroup(<NewMessage />));
    await fireEvent.press(await screen.findByTestId("new-message-person-ann"));
    expect(screen.queryByLabelText("Chat name")).toBeNull();
    await fireEvent.press(screen.getByTestId("new-message-start"));
    await screen.findByText("Start message");
    expect(startDirect).toHaveBeenCalledWith(viewer, "ann");
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c9");
  });

  it("asks for a name before it starts a chat with several people", async () => {
    startChat.mockResolvedValue({ ok: true, conversationId: "c10" });
    await render(inGroup(<NewMessage />));
    await fireEvent.press(await screen.findByTestId("new-message-person-ann"));
    await fireEvent.press(screen.getByTestId("new-message-person-bo"));
    await fireEvent.press(screen.getByTestId("new-message-start"));
    expect(startChat).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Chat name"), " Meal train ");
    await fireEvent.press(screen.getByTestId("new-message-start"));
    await screen.findByText("Start chat");
    expect(startChat).toHaveBeenCalledWith(viewer, ["ann", "bo"], "Meal train");
    expect(startDirect).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c10");
  });

  it("shows a refusal as it is and stays on the form", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    startDirect.mockResolvedValue({ ok: false, message: "That person can’t be messaged." });
    await render(inGroup(<NewMessage />));
    await fireEvent.press(await screen.findByTestId("new-message-person-ann"));
    await fireEvent.press(screen.getByTestId("new-message-start"));
    await screen.findByText("Start message");
    expect(alert).toHaveBeenCalledWith("Message not started", "That person can’t be messaged.");
    expect(mockBack).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it("stays where the member went when they cancel before the start finishes", async () => {
    let answer = (_: { ok: true; conversationId: string }) => undefined as void;
    startDirect.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = await render(inGroup(<NewMessage />));
    await fireEvent.press(await screen.findByTestId("new-message-person-ann"));
    await fireEvent.press(screen.getByTestId("new-message-start"));
    await act(async () => unmount());
    await act(async () => answer({ ok: true, conversationId: "c9" }));
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("a conversation's details", () => {
  it("lists the people, and a deleted member as such", async () => {
    const { conversation } = open(view({ kind: "chat", title: "Meal train", name: "Meal train", people: [ann, person("gone", "Deleted member", true)] }));
    await render(<ChatDetails viewer={viewer} conversation={conversation} onLeft={jest.fn()} />);
    expect(screen.getByText("Henry Mockingham (you)")).toBeTruthy();
    expect(screen.getByText("Ann Lee")).toBeTruthy();
    expect(screen.getByText("Deleted member")).toBeTruthy();
  });

  it.each(["direct", "chat", "group", "team"] as const)("says only that a %s conversation is end-to-end encrypted", async (kind) => {
    const { conversation } = open(view({ kind }));
    await render(<ChatDetails viewer={viewer} conversation={conversation} onLeft={jest.fn()} />);
    const line = within(screen.getByTestId("details-encrypted"));
    expect(line.getByText("End-to-end encrypted")).toBeTruthy();
    expect(line.getByTestId("icon-lock")).toBeTruthy();
    expect(screen.queryByText(/OpenMLS/)).toBeNull();
    expect(screen.getAllByText(/encrypt|two42|can read|can see/i)).toHaveLength(1);
  });

  it("has no Leave chat in a direct message", async () => {
    const { conversation } = open(view());
    await render(<ChatDetails viewer={viewer} conversation={conversation} onLeft={jest.fn()} />);
    expect(screen.queryByTestId("details-leave")).toBeNull();
  });

  it("leaves a chat only after the alert that says its messages go from this phone", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    leaveChat.mockResolvedValue({ ok: true });
    const onLeft = jest.fn();
    const { conversation } = open(view({ kind: "chat", title: "Meal train", name: "Meal train" }));
    await render(<ChatDetails viewer={viewer} conversation={conversation} onLeft={onLeft} />);
    await fireEvent.press(screen.getByTestId("details-leave"));
    expect(leaveChat).not.toHaveBeenCalled();
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe("Leave Meal train?");
    expect(body).toMatch(/deleted/);
    await act(async () => buttons!.find((button) => button.text === "Leave chat")!.onPress!());
    expect(leaveChat).toHaveBeenCalledWith(viewer, "c1");
    expect(onLeft).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
});
