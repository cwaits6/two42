import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement, ReactNode } from "react";
import * as ReactNative from "react-native";
import { Alert } from "react-native";

import type { ChatMessage, ChatPerson, ConversationRow, ConversationView, OpenConversation } from "@/data/messages/types";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { createStore } from "@/shared/store";
import { palette } from "@/theme/palette";

import * as iphoneDetails from "./ChatDetails";
import { ChatDetails, leaveTitle } from "./ChatDetails.android";
import * as iphoneComposer from "./Composer";
import { MESSAGE_MAX } from "./Composer.android";
import * as iphoneConversation from "./Conversation";
import { Conversation, typingLine } from "./Conversation.android";
import { MessageActions } from "./MessageActions.android";
import * as iphoneBubble from "./MessageBubble";
import { bubbleLabel, messageLine, statusLine } from "./MessageBubble.android";
import { MessagesList } from "./MessagesList.android";
import { NewMessage } from "./NewMessage.android";

type Options = { title?: string; headerRight?: () => ReactElement };
let mockOptions: Options = {};
const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  Stack: { Screen: ({ options }: { options: Options }) => ((mockOptions = { ...mockOptions, ...options }), null) },
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useFocusEffect: (run: () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => run(), [run]);
  },
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null }));
jest.mock("@/ui/reactions/EmojiPicker", () => ({ EmojiPicker: () => null }));
jest.mock("@/ui/reactions/reactionUsage", () => ({
  reactionUsage: {
    held: () => null,
    heldSkinTone: () => null,
    load: jest.fn(async () => ["❤️", "👍", "😂", "🙏", "😮", "😢"]),
    skinTone: async () => 0,
    setSkinTone: jest.fn(async () => {}),
    record: jest.fn(async () => {}),
  },
}));
jest.mock("@/services", () => ({
  backend: {
    setUpMessages: jest.fn(),
    conversations: jest.fn(),
    messageablePeople: jest.fn(),
    startDirect: jest.fn(),
    startChat: jest.fn(),
  },
}));

const setUp = jest.mocked(backend.setUpMessages);
const conversations = jest.mocked(backend.conversations);
const messageable = jest.mocked(backend.messageablePeople);
const startDirect = jest.mocked(backend.startDirect);
const startChat = jest.mocked(backend.startChat);
const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");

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
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: palette.light.clay };

const person = (id: string, name: string): ChatPerson => ({ id, name, firstName: name.split(" ")[0], photo: null, deleted: false });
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
  status: "sent",
  reactions: [],
  replyTo: null,
  photos: [],
  ...more,
});
const own = (id: string, more: Partial<ChatMessage> = {}) => message(id, { mine: true, senderId: "me", ...more });

const view = (more: Partial<ConversationView> = {}): ConversationView => ({
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  name: null,
  people: [ann],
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
    photo: jest.fn(async () => null),
    retry: jest.fn(),
    edit: jest.fn(async () => ({ ok: true as const })),
    remove: jest.fn(async () => ({ ok: true as const })),
    react: jest.fn(async () => ({ ok: true as const })),
    markRead: jest.fn(),
    typing: jest.fn(),
    close: jest.fn(),
  } satisfies OpenConversation;
  return { conversation, set: store.set };
}

const inGroup = (children: ReactNode) => <GroupContext.Provider value={{ viewer, group }}>{children}</GroupContext.Provider>;

beforeEach(() => {
  jest.clearAllMocks();
  mockOptions = {};
  phoneSetting.mockReturnValue("light");
  setUp.mockResolvedValue({ ok: true });
});

describe("the Messages list on Android", () => {
  it("sets this phone up, then lists each conversation with its newest message and unread count", async () => {
    conversations.mockResolvedValue([row({ unread: 2 }), row({ id: "c2", title: "Bo Reyes", people: [bo], preview: "On my way" })]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(1);
    expect(screen.getByText("See you there")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("messages-row-c2"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c2");
  });

  it("gives each row a 72dp target and draws the page in the mode the app is in", async () => {
    phoneSetting.mockReturnValue("dark");
    conversations.mockResolvedValue([row({ unread: 1 })]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByTestId("messages-row-c1")).toHaveStyle({ minHeight: 72 });
    expect(screen.getByText("Ann Lee")).toHaveStyle({ color: palette.dark.espresso });
    expect(screen.getByText("1")).toHaveStyle({ color: palette.dark.white });
  });

  it("says so when there are no conversations, and leaves New message to the floating button", async () => {
    conversations.mockResolvedValue([]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New message" })).toBeNull();
  });

  it("reads no conversations when this phone couldn't be set up, and tries again on request", async () => {
    setUp.mockResolvedValueOnce({ ok: false, message: "Couldn’t set up Messages on this phone." });
    conversations.mockResolvedValue([]);
    await render(inGroup(<MessagesList />));
    expect(await screen.findByText("Couldn’t set up Messages on this phone.")).toBeTruthy();
    expect(conversations).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No messages yet.")).toBeTruthy();
    expect(setUp).toHaveBeenCalledTimes(2);
  });
});

describe("a conversation on Android", () => {
  it("shows a message's time when it is tapped, and hides it on a second tap", async () => {
    const { conversation } = open(view({ messages: [message("m1"), message("m2", { at: "2026-03-05T15:04:00Z" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByTestId("message-time-m2")).toBeNull();
    await fireEvent.press(screen.getByTestId("message-bubble-m2"));
    expect(screen.getByTestId("message-time-m2")).toHaveTextContent("9:04 AM");
    await fireEvent.press(screen.getByTestId("message-bubble-m1"));
    expect(screen.queryByTestId("message-time-m2")).toBeNull();
    expect(screen.getByTestId("message-time-m1")).toHaveTextContent("9:00 AM");
    await fireEvent.press(screen.getByTestId("message-bubble-m1"));
    expect(screen.queryByTestId("message-time-m1")).toBeNull();
  });

  it("says what a message of photos alone holds, and shows a reply as a message", async () => {
    const photo = { id: "p1", w: 4, h: 3 };
    const { conversation } = open(
      view({
        messages: [
          message("m1", { text: "", photos: [photo] }),
          message("m2", { text: "", photos: [photo, { ...photo, id: "p2" }] }),
          message("m3", { text: "On my way", replyTo: "m1" }),
        ],
      }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByTestId("message-photos-m1")).toHaveTextContent("Photo");
    expect(screen.getByTestId("message-photos-m2")).toHaveTextContent("2 photos");
    expect(screen.getByText("On my way")).toBeTruthy();
    expect(screen.queryByTestId("message-photos-m3")).toBeNull();
  });

  it("says once, at the top, that messages are end-to-end encrypted", async () => {
    const { conversation } = open(view({ messages: [message("m1"), message("m2")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getAllByText("Messages are end-to-end encrypted")).toHaveLength(1);
  });

  it("shows Sending…, the wait for the other phone, and Seen under the viewer's own messages", async () => {
    const { conversation } = open(
      view({ waitingFor: "Ann", seenId: "m1", messages: [own("m1"), own("m2", { status: "sending" }), own("m3", { status: "waiting" })] }),
    );
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(screen.getByText("Waiting for Ann to open Messages")).toBeTruthy();
    expect(screen.getAllByText("Seen")).toHaveLength(1);
  });

  it("sends a failed message again once per tap on Not sent", async () => {
    const { conversation } = open(view({ messages: [own("m1", { status: "failed" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent.press(screen.getByText("Not sent. Tap to try again"));
    await fireEvent.press(screen.getByText("Not sent. Tap to try again"));
    expect(conversation.retry).toHaveBeenCalledTimes(1);
  });

  it("sends what is typed and tells the other person the viewer is typing", async () => {
    const { conversation } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByTestId("composer-send").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.changeText(screen.getByTestId("composer-input"), " See you at six ");
    expect(conversation.typing).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("composer-send"));
    expect(conversation.send).toHaveBeenCalledWith("See you at six", []);
    expect(screen.getByTestId("composer-input").props.value).toBe("");
  });

  it("marks the conversation read when it opens at its end, and again when a message arrives", async () => {
    const { conversation, set } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("conversation-list"), "layout", { nativeEvent: { layout: { height: 600 } } });
    expect(conversation.markRead).toHaveBeenCalled();
    const before = conversation.markRead.mock.calls.length;
    await act(async () => set(view({ messages: [message("m1"), message("m2")] })));
    expect(conversation.markRead.mock.calls.length).toBeGreaterThan(before);
  });

  it("opens the actions on press and hold, reacts, and closes the sheet", async () => {
    const { conversation } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.queryByTestId("message-actions")).toBeNull();
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    expect(screen.getByTestId("message-actions")).toBeTruthy();
    expect(screen.queryByTestId("message-edit")).toBeNull();
    await fireEvent.press(await screen.findByTestId("reaction-👍"));
    expect(conversation.react).toHaveBeenCalledWith("m1", "👍");
    expect(screen.queryByTestId("message-actions")).toBeNull();
  });

  it("edits the viewer's own message from the sheet, through the composer", async () => {
    const { conversation } = open(view({ messages: [own("m1", { text: "Six works" })] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    await fireEvent.press(screen.getByTestId("message-edit"));
    expect(screen.getByText("Editing message")).toBeTruthy();
    expect(screen.getByTestId("composer-input").props.value).toBe("Six works");
    await fireEvent.changeText(screen.getByTestId("composer-input"), "Seven works");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(conversation.edit).toHaveBeenCalledWith("m1", "Seven works", []);
  });

  it("keeps the changed text in the composer when an edit isn't saved, so it can be tried again", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const { conversation } = open(view({ messages: [own("m1", { text: "Six works" })] }));
    conversation.edit.mockResolvedValueOnce({ ok: false, message: "No connection." } as never);
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    await fireEvent.press(screen.getByTestId("message-edit"));
    await fireEvent.changeText(screen.getByTestId("composer-input"), "Seven works");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(alert).toHaveBeenCalledWith("Message not changed", "No connection.");
    expect(screen.getByText("Editing message")).toBeTruthy();
    expect(screen.getByTestId("composer-input").props.value).toBe("Seven works");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(conversation.edit).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Editing message")).toBeNull();
  });

  it("leaves another message's sheet open when an earlier reaction finishes saving", async () => {
    const { conversation } = open(view({ messages: [message("m1"), message("m2")] }));
    let finish: (value: { ok: true }) => void = () => {};
    conversation.react.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)) as never);
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    await fireEvent.press(await screen.findByTestId("reaction-👍"));
    await fireEvent(screen.getByTestId("message-actions-modal"), "requestClose");
    await fireEvent(screen.getByTestId("message-bubble-m2"), "longPress");
    await act(async () => finish({ ok: true }));
    expect(screen.getByTestId("message-actions")).toBeTruthy();
  });

  it("doesn't put a name in when it would take the message past its limit", async () => {
    const { conversation } = open(view({ messages: [message("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    const full = `${"a".repeat(3996)} @An`;
    await fireEvent.changeText(screen.getByTestId("composer-input"), full);
    await fireEvent(screen.getByTestId("composer-input"), "selectionChange", { nativeEvent: { selection: { start: full.length, end: full.length } } });
    await fireEvent.press(screen.getByTestId("mention-ann"));
    expect(screen.getByTestId("composer-input").props.value).toBe(full);
  });

  it("deletes the viewer's own message only after the question is answered Delete", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const { conversation } = open(view({ messages: [own("m1")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    await fireEvent(screen.getByTestId("message-bubble-m1"), "longPress");
    await fireEvent.press(screen.getByTestId("message-delete"));
    expect(conversation.remove).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith("Delete this message?", "It is deleted for everyone in the conversation.", expect.any(Array));
    const buttons = alert.mock.calls[0][2]!;
    await act(async () => buttons.find((button) => button.text === "Delete")!.onPress!());
    expect(conversation.remove).toHaveBeenCalledWith("m1");
    alert.mockRestore();
  });

  it("draws bubbles in the mode the app is in", async () => {
    phoneSetting.mockReturnValue("dark");
    const { conversation } = open(view({ messages: [message("m1"), own("m2")] }));
    await render(<Conversation viewer={viewer} conversation={conversation} />);
    expect(screen.getByTestId("message-bubble-m1")).toHaveStyle({ backgroundColor: palette.dark.card, minHeight: 48 });
    expect(screen.getByTestId("message-bubble-m2")).toHaveStyle({ backgroundColor: palette.dark.clay });
    expect(screen.getByText("text m1")).toHaveStyle({ color: palette.dark.espresso });
  });
});

describe("the message actions sheet on Android", () => {
  const props = { viewerId: "me", busy: false, onReact: jest.fn(async () => ({ ok: true as const })), onEdit: jest.fn(), onDelete: jest.fn() };

  it("closes on the system Back and on a tap above the sheet", async () => {
    const onClose = jest.fn();
    await render(<MessageActions {...props} message={message("m1")} onClose={onClose} />);
    await fireEvent(screen.getByTestId("message-actions-modal"), "requestClose");
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("message-actions-close"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("holds Edit and Delete back until the viewer's message has reached the server", async () => {
    await render(<MessageActions {...props} message={own("m1", { status: "sending" })} onClose={jest.fn()} />);
    expect(screen.getByTestId("message-edit").props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId("message-delete").props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("names a message of photos alone above the reactions", async () => {
    await render(<MessageActions {...props} message={message("m1", { text: "", photos: [{ id: "p1", w: 4, h: 3 }] })} onClose={jest.fn()} />);
    expect(screen.getByText("Photo")).toBeTruthy();
  });

  it("lists who reacted, and stays shut with no message", async () => {
    const reactions = [{ emoji: "👍", count: 2, mine: true, names: ["You", "Ann"] }];
    const { rerender } = await render(<MessageActions {...props} message={message("m1", { reactions })} onClose={jest.fn()} />);
    expect(screen.getByText("👍  You, Ann")).toBeTruthy();
    expect(screen.getByTestId("reaction-👍").props.accessibilityState).toMatchObject({ selected: true });
    await rerender(<MessageActions {...props} message={null} onClose={jest.fn()} />);
    expect(screen.queryByTestId("message-actions")).toBeNull();
  });

  it("reads the quick reactions again each time it opens", async () => {
    const { reactionUsage } = jest.requireMock<{ reactionUsage: { load: jest.Mock } }>("@/ui/reactions/reactionUsage");
    const { rerender } = await render(<MessageActions {...props} message={message("m1")} onClose={jest.fn()} />);
    expect(await screen.findByTestId("reaction-😢")).toBeTruthy();
    await rerender(<MessageActions {...props} message={null} onClose={jest.fn()} />);
    reactionUsage.load.mockResolvedValueOnce(["🎉", "❤️", "👍", "😂", "🙏", "😮"]);
    await rerender(<MessageActions {...props} message={message("m2")} onClose={jest.fn()} />);
    expect(await screen.findByTestId("reaction-🎉")).toBeTruthy();
    expect(screen.queryByTestId("reaction-😢")).toBeNull();
  });
});

describe("New message on Android", () => {
  it("searches the people who can be messaged", async () => {
    messageable.mockResolvedValue([ann, bo]);
    await render(inGroup(<NewMessage />));
    expect(await screen.findByText("Ann Lee")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("new-message-search"), "bo");
    expect(screen.queryByText("Ann Lee")).toBeNull();
    expect(screen.getByText("Bo Reyes")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("new-message-search"), "zz");
    expect(screen.getByText("No one matches your search.")).toBeTruthy();
  });

  it("starts a direct message with the one person chosen, and opens it", async () => {
    messageable.mockResolvedValue([ann, bo]);
    startDirect.mockResolvedValue({ ok: true, conversationId: "c9" });
    await render(inGroup(<NewMessage />));
    const start = () => screen.getByTestId("new-message-start");
    expect((await screen.findByTestId("new-message-start")).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByTestId("new-message-person-ann"));
    await fireEvent.press(screen.getByTestId("new-message-person-bo"));
    expect(screen.getByTestId("new-message-person-ann").props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByTestId("new-message-person-bo").props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(start());
    expect(startDirect).toHaveBeenCalledWith(viewer, "bo");
    expect(startChat).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c9");
  });

  it("puts Start in the top bar too, off until someone is chosen", async () => {
    messageable.mockResolvedValue([ann]);
    startDirect.mockResolvedValue({ ok: true, conversationId: "c9" });
    await render(inGroup(<NewMessage />));
    await screen.findByText("Ann Lee");
    expect(mockOptions.title).toBe("New message");
    const top = await render(mockOptions.headerRight!());
    expect(top.getByRole("button", { name: "Start" }).props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("says why when the message couldn't be started, and stays on the screen", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    messageable.mockResolvedValue([ann]);
    startDirect.mockResolvedValue({ ok: false, message: "Ann hasn’t set up Messages yet." });
    await render(inGroup(<NewMessage />));
    await fireEvent.press(await screen.findByTestId("new-message-person-ann"));
    await fireEvent.press(screen.getByTestId("new-message-start"));
    expect(alert).toHaveBeenCalledWith("Message not started", "Ann hasn’t set up Messages yet.");
    expect(mockBack).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});

describe("conversation details on Android", () => {
  it("lists the viewer and the other person, and says the messages are encrypted", async () => {
    phoneSetting.mockReturnValue("dark");
    const { conversation } = open(view());
    await render(<ChatDetails viewer={viewer} conversation={conversation} />);
    expect(screen.getByText("Henry Mockingham (you)")).toHaveStyle({ color: palette.dark.espresso });
    expect(screen.getByText("Ann Lee")).toBeTruthy();
    expect(screen.getByText("End-to-end encrypted. Only the people here can read these messages. two42 sees who is here and when each message was sent, never what it says.")).toBeTruthy();
  });
});

// On Android "./Conversation" is the Android file, so it can't borrow these from the iPhone's.
describe("the words the Android files share with the iPhone's", () => {
  it("are the same for typing, a message's status, its label and the leave question", () => {
    for (const typing of [[], ["Ann"], ["Ann", "Bo"], ["Ann", "Bo", "Cy"]]) {
      for (const kind of ["direct", "chat"] as const) {
        expect(typingLine({ kind, typing })).toBe(iphoneConversation.typingLine({ kind, typing }));
      }
    }
    for (const status of ["sent", "sending", "waiting", "failed"] as const) {
      for (const waitingFor of [null, "Ann"]) {
        expect(statusLine({ status }, waitingFor)).toBe(iphoneBubble.statusLine({ status }, waitingFor));
      }
    }
    const reactions = [{ emoji: "👍", count: 2, mine: true, names: ["You", "Ann"] }];
    const photo = { id: "p1", w: 4, h: 3 };
    for (const one of [
      message("m1"),
      own("m2", { edited: true, reactions }),
      message("m3", { deleted: true }),
      message("m4", { text: "", photos: [photo] }),
      message("m5", { photos: [photo, { ...photo, id: "p2" }], replyTo: "m1" }),
      message("m6", { deleted: true, text: "", photos: [photo] }),
    ]) {
      for (const replyTo of [null, "Bo Reyes"]) {
        expect(bubbleLabel(one, "Ann Lee", "9:00 AM", replyTo)).toBe(iphoneBubble.bubbleLabel(one, "Ann Lee", "9:00 AM", replyTo));
      }
      expect(messageLine(one)).toBe(iphoneBubble.messageLine(one));
    }
    expect(leaveTitle({ name: "Meal train" })).toBe(iphoneDetails.leaveTitle({ name: "Meal train" }));
    expect(leaveTitle({ name: null })).toBe(iphoneDetails.leaveTitle({ name: null }));
    expect(MESSAGE_MAX).toBe(iphoneComposer.MESSAGE_MAX);
  });
});
