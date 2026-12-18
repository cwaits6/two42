import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { BackHandler, Pressable, Text } from "react-native";

import { useDrawer } from "./drawer";
import { GroupDrawer } from "./GroupDrawer.android";

const mockNavigate = jest.fn();
const mockPush = jest.fn();
let mockPathname = "/g/g1/calendar";
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
  usePathname: () => mockPathname,
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// The drawer's own animation needs native gestures; what matters here is what it holds and when it shows.
// Like the real drawer, the content stays mounted while shut.
jest.mock("react-native-drawer-layout", () => {
  const { View: MockView } = jest.requireActual("react-native");
  return {
    Drawer: ({ open, renderDrawerContent, children }: { open: boolean; renderDrawerContent: () => ReactNode; children: ReactNode }) => (
      <>
        <MockView testID={open ? "drawer-open" : "drawer-shut"}>{renderDrawerContent()}</MockView>
        {children}
      </>
    ),
  };
});

let mockGroup = { groupId: "g1", name: "Best Group", color: "#B85C38", isLeader: false, permissions: [] as string[] };
let mockAreas = { serving: false, supperClub: false };
let mockAllGroups = false;
jest.mock("./GroupContext", () => ({ useGroup: () => ({ viewer: { profileId: "p1" }, group: mockGroup }) }));
jest.mock("./MemberContext", () => ({ useMember: () => ({ groups: [{ groupId: "g1" }, { groupId: "g2" }] }) }));
const mockUseGroupAreas = jest.fn((_refreshing?: boolean) => mockAreas);
jest.mock("@/screens/groupAreas", () => ({ useGroupAreas: (refreshing?: boolean) => mockUseGroupAreas(refreshing) }));
jest.mock("@/services", () => ({
  activeGroup: { allGroups: { get: () => mockAllGroups, subscribe: () => () => {} } },
}));

function Opener() {
  const drawer = useDrawer();
  return (
    <Pressable accessibilityRole="button" onPress={drawer.open}>
      <Text>Open menu</Text>
    </Pressable>
  );
}

async function openDrawer() {
  await render(
    <GroupDrawer>
      <Opener />
    </GroupDrawer>,
  );
  await act(async () => fireEvent.press(screen.getByText("Open menu")));
}

const backPress = { type: "hardwareBackPress", timeStamp: 0 };

const backListeners = () => {
  const added = jest.spyOn(BackHandler, "addEventListener");
  return () => added.mock.calls.map((call) => call[1]);
};

beforeEach(() => {
  mockNavigate.mockReset();
  mockPush.mockReset();
  mockPathname = "/g/g1/calendar";
  mockGroup = { groupId: "g1", name: "Best Group", color: "#B85C38", isLeader: false, permissions: [] };
  mockAreas = { serving: false, supperClub: false };
  mockAllGroups = false;
});

afterEach(() => jest.restoreAllMocks());

describe("GroupDrawer on Android", () => {
  it("stays shut until the menu button opens it", async () => {
    await render(
      <GroupDrawer>
        <Opener />
      </GroupDrawer>,
    );
    expect(screen.getByTestId("drawer-shut")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText("Open menu")));
    expect(screen.getByTestId("drawer-open")).toBeTruthy();
  });

  it("lists a member's group pages, and the switcher with the group's name", async () => {
    await openDrawer();
    expect(screen.getByLabelText("Best Group. Switch group")).toBeTruthy();
    for (const label of ["Prayer", "Announcements", "Lessons", "Give", "About"]) expect(screen.getByLabelText(label)).toBeTruthy();
    for (const label of ["Serving", "Supper club", "Group settings"]) expect(screen.queryByLabelText(label)).toBeNull();
  });

  it("adds Serving, Supper club and Group settings where the Group tab has them", async () => {
    mockGroup = { ...mockGroup, isLeader: true };
    mockAreas = { serving: true, supperClub: true };
    await openDrawer();
    for (const label of ["Serving", "Supper club", "Group settings"]) expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByText("Leader")).toBeTruthy();
  });

  it("reads the group's areas again each time it opens", async () => {
    mockUseGroupAreas.mockClear();
    await openDrawer();
    await act(async () => fireEvent.press(screen.getByLabelText("Announcements")));
    await act(async () => fireEvent.press(screen.getByText("Open menu")));
    const shown = mockUseGroupAreas.mock.calls.map((call) => call[0]).filter((value, i, all) => i === 0 || value !== all[i - 1]);
    expect(shown).toEqual([false, true, false, true]);
  });

  it("closes and opens the page it was asked for", async () => {
    await openDrawer();
    await act(async () => fireEvent.press(screen.getByLabelText("Announcements")));
    expect(mockNavigate).toHaveBeenCalledWith("/g/g1/announcements");
    expect(screen.getByTestId("drawer-shut")).toBeTruthy();
  });

  it("closes and opens the group switcher", async () => {
    await openDrawer();
    await act(async () => fireEvent.press(screen.getByTestId("drawer-switch-group")));
    expect(mockPush).toHaveBeenCalledWith("/switch-group");
    expect(screen.getByTestId("drawer-shut")).toBeTruthy();
  });

  it("marks the page on screen", async () => {
    mockPathname = "/g/g1/group/prayer/p1";
    await openDrawer();
    expect(screen.getByLabelText("Prayer")).toHaveProp("accessibilityState", { selected: true });
    expect(screen.getByLabelText("Give")).toHaveProp("accessibilityState", { selected: false });
  });

  it("says All groups on Home or Calendar when every group shows there", async () => {
    mockAllGroups = true;
    await openDrawer();
    expect(screen.getByLabelText("Switch group. Showing all groups")).toBeTruthy();
  });

  it("names the group on a group page even with All groups chosen", async () => {
    mockAllGroups = true;
    mockPathname = "/g/g1/group/give";
    await openDrawer();
    expect(screen.getByLabelText("Best Group. Switch group")).toBeTruthy();
  });

  it("closes on the system Back before anything under it goes back", async () => {
    const listeners = backListeners();
    await openDrawer();
    const handler = listeners().at(-1);
    let handled: boolean | null | undefined;
    await act(async () => {
      handled = handler?.(backPress);
    });
    expect(handled).toBe(true);
    expect(screen.getByTestId("drawer-shut")).toBeTruthy();
  });

  it("leaves the system Back alone while shut", async () => {
    const remove = jest.fn();
    const added = jest.spyOn(BackHandler, "addEventListener").mockReturnValue({ remove });
    await render(
      <GroupDrawer>
        <Opener />
      </GroupDrawer>,
    );
    expect(added).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(screen.getByText("Open menu")));
    expect(added).toHaveBeenCalledTimes(1);
    await act(async () => added.mock.calls[0][1](backPress));
    expect(remove).toHaveBeenCalled();
    added.mockRestore();
  });

  it("gives every item at least a 48dp target", async () => {
    mockGroup = { ...mockGroup, isLeader: true };
    await openDrawer();
    for (const id of ["drawer-switch-group", "drawer-prayer", "drawer-settings"]) {
      expect(screen.getByTestId(id)).toHaveStyle({ minHeight: 56 });
    }
  });
});
