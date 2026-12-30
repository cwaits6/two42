import { act, render, screen, within } from "@testing-library/react-native";
import { Platform, Text } from "react-native";

import ConversationScreen from "@/app/(member)/g/[groupId]/messages/[conversationId]/index";
import type { ChatMessage, ConversationView, OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { createStore } from "@/shared/store";

import { Conversation } from "./Conversation";
import { ReplyThread } from "./ReplyThread";

let mockState: { status: string; data?: unknown };

jest.mock("react-native/Libraries/Components/Keyboard/KeyboardAvoidingView", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View testID="above-keyboard" {...props} /> };
});
jest.mock("expo-router", () => {
  const { Text: Label } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ accessibilityLabel }: { accessibilityLabel?: string }) => <Label>{accessibilityLabel}</Label>,
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    useLocalSearchParams: () => ({ conversationId: "c1" }),
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: () => {},
  };
});
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 64 }));
jest.mock("expo-blur", () => ({ BlurView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/member/GroupContext", () => ({ useGroup: () => ({ viewer: { userId: "me" }, group: { groupId: "g1" } }) }));
jest.mock("@/services", () => ({ backend: jest.requireActual("./lock/testOpenLock").openLock() }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, useToolbarIcon: () => () => undefined }));
jest.mock("@/ui/reactions/reactionUsage", () => ({
  reactionUsage: { held: () => null, heldSkinTone: () => null, load: async () => [], skinTone: async () => 0, record: async () => {} },
}));
jest.mock("./useConversation", () => ({ useConversation: () => ({ state: mockState, reload: () => {} }) }));
jest.mock("./useConversationSafety", () => ({ useConversationSafety: () => undefined }));

const message: ChatMessage = {
  id: "m1",
  senderId: "ann",
  mine: false,
  text: "Who is driving?",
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
};
const view: ConversationView = {
  id: "c1",
  kind: "direct",
  title: "Ann Lee",
  name: null,
  people: [],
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
};
const store = createStore(view);
const conversation = { get: store.get, subscribe: store.subscribe, markRead: () => {}, close: () => {} } as unknown as OpenConversation;
const viewer = { userId: "me", timeZone: "America/Chicago" } as Viewer;

beforeEach(() => {
  jest.replaceProperty(Platform, "OS", "android");
});
afterEach(() => jest.restoreAllMocks());

describe("Messages on Android", () => {
  it("lifts a conversation's message box above the keyboard", async () => {
    await render(<Conversation viewer={viewer} conversation={conversation} headerHeight={64} />);
    const lifted = screen.getByTestId("above-keyboard");
    expect(lifted.props.behavior).toBe("padding");
    expect(within(lifted).getByTestId("composer-input")).toBeTruthy();
  });

  it("lifts the reply thread's message box above the keyboard", async () => {
    const nothing = () => {};
    await render(
      <ReplyThread
        thread={[message]}
        zone="America/Chicago"
        still
        senderName={() => "Ann"}
        mentionable={[]}
        loadPhoto={async () => ""}
        onOpenPhoto={nothing}
        onSend={nothing}
        onTyping={nothing}
        onRetry={nothing}
        onLongPress={nothing}
        onReact={nothing}
        onClose={nothing}
      >
        <Text>sheet</Text>
      </ReplyThread>,
    );
    const lifted = screen.getByTestId("above-keyboard");
    expect(lifted.props.behavior).toBe("padding");
    expect(within(lifted).getByTestId("reply-composer-input")).toBeTruthy();
  });

  it("gives the top bar its Details button only once the messages are ready", async () => {
    mockState = { status: "loading" };
    const shown = await render(<ConversationScreen />);
    await act(async () => {});
    expect(screen.queryByText("Details")).toBeNull();
    mockState = { status: "ready", data: conversation };
    await shown.rerender(<ConversationScreen />);
    expect(screen.getByText("Details")).toBeTruthy();
  });
});
