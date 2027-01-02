import { router, Slot, Stack } from "expo-router";
import { act, renderRouter, screen } from "expo-router/testing-library";
import { Text } from "react-native";

import GroupTabs from "@/app/(member)/g/[groupId]/_layout";
import type { GroupMembership, Viewer } from "@/data/types";
import { backend } from "@/services";

import { messagesSettingSaved } from "./messagesAnswer";
import { resetMessagesState } from "./messagesState";

// The real tab bar, so the move to Home is the router's own.
jest.mock("expo-secure-store", () => ({ getItem: () => null, setItemAsync: jest.fn(async () => {}), deleteItemAsync: jest.fn(async () => {}) }));
jest.mock("@/ui/Icon", () => ({ tabIcon: () => ({}) }));
const mockViewer = { userId: "me", orgId: "o1" } as Viewer;
const mockGroup = { groupId: "g1", name: "Group A" } as GroupMembership;
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: mockViewer, groups: [mockGroup], refreshing: false }) }));
jest.mock("@/services", () => ({
  activeGroup: { select: jest.fn(async () => {}) },
  backend: { messagesEnabled: jest.fn(), watchMessages: jest.fn(() => () => {}) },
}));

const page = (name: string) =>
  function Page() {
    return <Text>{name}</Text>;
  };

beforeEach(resetMessagesState);

async function openMessages(): Promise<(on: boolean) => void> {
  let answer: (on: boolean) => void = () => {};
  jest.mocked(backend.messagesEnabled).mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await renderRouter(
    {
      _layout: () => <Slot />,
      "g/[groupId]/_layout": GroupTabs,
      "g/[groupId]/(home)/index": page("Home page"),
      "g/[groupId]/calendar/index": page("Calendar page"),
      "g/[groupId]/messages/index": page("Messages page"),
      "g/[groupId]/directory/index": page("Directory page"),
      "g/[groupId]/group/index": page("Group page"),
    },
    { initialUrl: "/g/g1/messages" },
  );
  expect(screen).toHavePathname("/g/g1/messages");
  return (on) => answer(on);
}

it("goes to Home when Messages was opened before the answer, and it is off", async () => {
  const answer = await openMessages();
  await act(async () => answer(false));
  expect(screen).toHavePathname("/g/g1");
});

it("stays on Messages when the answer is on", async () => {
  const answer = await openMessages();
  await act(async () => answer(true));
  expect(screen).toHavePathname("/g/g1/messages");
});

it("keeps the profile menu open when Messages is turned off there, and closing it lands on Home", async () => {
  jest.mocked(backend.messagesEnabled).mockResolvedValue(true);
  await renderRouter(
    {
      _layout: () => <Stack />,
      "g/[groupId]/_layout": GroupTabs,
      "g/[groupId]/(home)/index": page("Home page"),
      "g/[groupId]/calendar/index": page("Calendar page"),
      "g/[groupId]/messages/index": page("Messages page"),
      "g/[groupId]/directory/index": page("Directory page"),
      "g/[groupId]/group/index": page("Group page"),
      profile: page("Church settings page"),
    },
    { initialUrl: "/g/g1/messages" },
  );
  await act(async () => router.push("/profile"));
  await act(async () => messagesSettingSaved(mockViewer, false));
  expect(screen).toHavePathname("/profile");
  expect(screen.getByText("Church settings page")).toBeTruthy();
  await act(async () => router.back());
  expect(screen).toHavePathname("/g/g1");
  expect(screen.getByText("Home page")).toBeTruthy();
});
