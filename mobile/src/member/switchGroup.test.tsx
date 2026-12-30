import { fireEvent } from "@testing-library/react-native";
import { router, Stack } from "expo-router";
import { act, renderRouter, screen } from "expo-router/testing-library";
import { Text } from "react-native";

import GroupTabs from "@/app/(member)/g/[groupId]/_layout";
import SwitchGroup from "@/app/(member)/switch-group";
import type { GroupMembership, Viewer } from "@/data/types";
import { activeGroup } from "@/services";

import { groupSwitch } from "./groupSwitch";

// The real tabs, sheet and store, over a phone storage that never answers.
jest.mock("expo-secure-store", () => ({ getItem: () => null, setItemAsync: jest.fn(async () => {}), deleteItemAsync: jest.fn(async () => {}) }));
jest.mock("@/ui/Icon", () => ({ Icon: () => null, tabIcon: () => ({}) }));
const mockViewer = { userId: "me", orgId: "o1" } as Viewer;
const mockGroups = [
  { groupId: "a", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" },
  { groupId: "b", name: "Group B", isLeader: false, permissions: [], color: "#2F6E45" },
] as GroupMembership[];
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: mockViewer, groups: mockGroups, refreshing: false }) }));
jest.mock("@/services", () => {
  const { createActiveGroupStore } = jest.requireActual("@/groups/activeGroup");
  const never = () => new Promise(() => {});
  return {
    activeGroup: createActiveGroupStore({ getItem: never, setItem: never, removeItem: never }),
    backend: { messagesEnabled: jest.fn(async () => false), watchMessages: jest.fn(() => () => {}) },
  };
});

const page = (name: string) =>
  function Page() {
    return <Text>{name}</Text>;
  };

const tabs = [
  ["Home", "/g/a"],
  ["Calendar", "/g/a/calendar"],
  ["Directory", "/g/a/directory"],
  ["Group", "/g/a/group"],
] as const;

async function openSheetFrom(path: string) {
  await renderRouterAt(path);
  await act(async () => router.push("/switch-group"));
  expect(screen).toHavePathname("/switch-group");
}

async function renderRouterAt(path: string) {
  await renderRouter(
    {
      _layout: () => <Stack />,
      "g/[groupId]/_layout": GroupTabs,
      "g/[groupId]/(home)/index": page("Home page"),
      "g/[groupId]/calendar/index": page("Calendar page"),
      "g/[groupId]/messages/index": page("Messages page"),
      "g/[groupId]/directory/index": page("Directory page"),
      "g/[groupId]/group/index": page("Group page"),
      "switch-group": SwitchGroup,
      "find-a-group": page("Find a group page"),
    },
    { initialUrl: path },
  );
  expect(screen).toHavePathname(path);
}

function expectSheetClosed() {
  expect(screen.queryByText("Switch group")).toBeNull();
  expect(groupSwitch.take()).toBeNull();
}

beforeEach(() => {
  groupSwitch.take();
  activeGroup.showAll(false);
});

describe("the Switch group sheet, while the phone can't save the choice", () => {
  it.each(tabs)("closes and opens the group chosen from %s, and turns All groups off", async (_tab, path) => {
    activeGroup.showAll(true);
    await openSheetFrom(path);
    await fireEvent.press(screen.getByTestId("group-row-b"));
    expectSheetClosed();
    expect(screen).toHavePathname("/g/b");
    expect(activeGroup.get()).toBe("b");
    expect(activeGroup.allGroups.get()).toBe(false);
  });

  it.each(tabs)("closes on All groups chosen from %s", async (tab, path) => {
    await openSheetFrom(path);
    await fireEvent.press(screen.getByTestId("group-row-all"));
    expectSheetClosed();
    expect(screen).toHavePathname(tab === "Calendar" ? path : "/g/a");
    expect(activeGroup.allGroups.get()).toBe(true);
  });

  it.each(tabs)("closes and opens Find a group from %s", async (_tab, path) => {
    await openSheetFrom(path);
    await fireEvent.press(screen.getByLabelText("Find a group"));
    expectSheetClosed();
    expect(screen).toHavePathname("/find-a-group");
  });

  it("takes only the first of two quick taps", async () => {
    await openSheetFrom("/g/a/directory");
    const first = screen.getByTestId("group-row-b");
    const second = screen.getByTestId("group-row-all");
    await act(async () => {
      void fireEvent.press(first);
      void fireEvent.press(second);
    });
    expectSheetClosed();
    expect(screen).toHavePathname("/g/b");
    expect(activeGroup.allGroups.get()).toBe(false);
  });
});
