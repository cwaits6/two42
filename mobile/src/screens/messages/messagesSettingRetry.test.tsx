import { router, Slot, Stack } from "expo-router";
import { act, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { Text } from "react-native";

import GroupTabs from "@/app/(member)/g/[groupId]/_layout";
import type { OpenConversation } from "@/data/messages/types";
import type { GroupMembership, Viewer } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";

import { MessagesList } from "./MessagesList";
import { resetMessagesState } from "./messagesState";
import { useConversation } from "./useConversation";

// The real tab bar and the real list, so opening the tab is what asks again; the app never leaves the front.
jest.mock("expo-secure-store", () => ({ getItem: () => null, setItemAsync: jest.fn(async () => {}), deleteItemAsync: jest.fn(async () => {}) }));
jest.mock("@/ui/Icon", () => ({ tabIcon: () => ({}), Icon: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
jest.mock("./backup/useBackupPrompt", () => ({ useBackupPrompt: () => ({ prompt: "none", done: () => {} }) }));
jest.mock("./backup/BackupFlow", () => ({ BackupFlow: () => null }));
const mockViewer = { userId: "me", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const mockGroup = { groupId: "g1", name: "Group A" } as GroupMembership;
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: mockViewer, groups: [mockGroup], refreshing: false }) }));
jest.mock("@/services", () => ({
  activeGroup: { select: jest.fn(async () => {}) },
  backend: {
    ...jest.requireActual("@/screens/messages/lock/testOpenLock").openLock(),
    messagesEnabled: jest.fn(),
    watchMessages: jest.fn(() => () => {}),
    setUpMessages: jest.fn(),
    conversations: jest.fn(async () => []),
    openConversation: jest.fn(),
  },
}));

const enabled = jest.mocked(backend.messagesEnabled);
const watch = jest.mocked(backend.watchMessages);
const setUp = jest.mocked(backend.setUpMessages);
const offline = () => Promise.reject(new Error("offline"));

const page = (name: string) =>
  function Page() {
    return <Text>{name}</Text>;
  };

function ConversationPage() {
  const { viewer } = useGroup();
  const { state } = useConversation(viewer, "c1", "/g/[groupId]/messages/[id]");
  return <Text>{`Conversation ${state.status}`}</Text>;
}

async function start(initialUrl: string) {
  await renderRouter(
    {
      _layout: () => <Slot />,
      "g/[groupId]/_layout": GroupTabs,
      "g/[groupId]/(home)/index": page("Home page"),
      "g/[groupId]/calendar/index": page("Calendar page"),
      "g/[groupId]/messages/_layout": { unstable_settings: { anchor: "index" }, default: () => <Stack /> },
      "g/[groupId]/messages/index": MessagesList,
      "g/[groupId]/messages/[conversationId]": ConversationPage,
      "g/[groupId]/directory/index": page("Directory page"),
      "g/[groupId]/group/index": page("Group page"),
    },
    { initialUrl },
  );
  await act(async () => {});
}

const openTab = () => act(async () => router.navigate("/g/g1/messages"));

beforeEach(() => {
  jest.clearAllMocks();
  enabled.mockReset();
  resetMessagesState();
  setUp.mockResolvedValue({ ok: true });
});

it("listens for messages once the tab is opened, when the read at the start failed and Messages is on", async () => {
  enabled.mockImplementationOnce(offline).mockResolvedValue(true);
  await start("/g/g1");
  expect(enabled).toHaveBeenCalledTimes(1);
  expect(setUp).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
  await openTab();
  await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
  expect(enabled).toHaveBeenCalledTimes(2);
  expect(setUp).toHaveBeenCalledTimes(1);
});

it("goes to Home and sets nothing up when the tab is opened after a failed read, and Messages is off", async () => {
  enabled.mockImplementationOnce(offline).mockResolvedValue(false);
  await start("/g/g1");
  await openTab();
  await waitFor(() => expect(screen).toHavePathname("/g/g1"));
  expect(enabled).toHaveBeenCalledTimes(2);
  expect(setUp).not.toHaveBeenCalled();
});

it("listens for messages once setup succeeds, when the read made as the tab opened failed too", async () => {
  enabled.mockImplementationOnce(offline).mockImplementationOnce(offline).mockResolvedValue(true);
  await start("/g/g1");
  await openTab();
  await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
  expect(enabled).toHaveBeenCalledTimes(3);
  expect(setUp).toHaveBeenCalledTimes(1);
});

it("listens for messages once a conversation opens, when the setting couldn't be read before it", async () => {
  let open: (conversation: OpenConversation) => void = () => {};
  jest.mocked(backend.openConversation).mockReturnValue(new Promise((resolve) => (open = resolve)));
  enabled.mockImplementationOnce(offline).mockResolvedValue(true);
  await start("/g/g1/messages/c1");
  expect(watch).not.toHaveBeenCalled();
  await act(async () => open({ close: () => {} } as unknown as OpenConversation));
  expect(screen.getByText("Conversation ready")).toBeTruthy();
  await waitFor(() => expect(watch).toHaveBeenCalledTimes(1));
});
