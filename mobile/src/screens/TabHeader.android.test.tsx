import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";

import { DrawerContext } from "@/member/drawer";

import { TabHeader } from "./TabHeader.android";

type Options = { title?: string; headerTitle?: string; headerLeft?: () => ReactElement; headerRight?: () => ReactElement };
let mockOptions: Options = {};
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: ({ options }: { options: Options }) => ((mockOptions = options), null) },
  useRouter: () => ({ push: mockPush }),
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/ui/Avatar", () => ({ Avatar: () => null }));
// The test runs as an iPhone, which would pick the iPhone's empty Add button.
jest.mock("@/ui/AddFab", () => jest.requireActual("../ui/AddFab.android"));
jest.mock("@/member/GroupContext", () => ({
  useGroup: () => ({ viewer: { firstName: "Henry", lastName: "Mockingham", preferredName: null, avatarUrl: null }, group: { name: "Best Group" } }),
}));

const open = jest.fn();
const withDrawer = (node: ReactElement) => <DrawerContext.Provider value={{ open }}>{node}</DrawerContext.Provider>;

beforeEach(() => {
  mockOptions = {};
  open.mockReset();
  mockPush.mockReset();
});

describe("TabHeader on Android", () => {
  it("titles the top bar with the group's name, or All groups", async () => {
    await render(<TabHeader title="Calendar" />);
    expect(mockOptions).toMatchObject({ title: "Calendar", headerTitle: "Best Group" });
    await render(<TabHeader title="Calendar" all />);
    expect(mockOptions.headerTitle).toBe("All groups");
  });

  it("opens the drawer from a 48dp menu button, and the profile menu from the photo", async () => {
    await render(<TabHeader title="Home" />);
    await render(withDrawer(mockOptions.headerLeft!()));
    const menu = screen.getByRole("button", { name: "Open menu" });
    expect(menu).toHaveStyle({ width: 48, height: 48 });
    await fireEvent.press(menu);
    expect(open).toHaveBeenCalledTimes(1);

    await render(withDrawer(mockOptions.headerRight!()));
    const profile = screen.getByRole("button", { name: "Profile menu" });
    expect(profile).toHaveStyle({ width: 48, height: 48 });
    await fireEvent.press(profile);
    expect(mockPush).toHaveBeenCalledWith("/profile");
  });

  it("shows a floating Add button only for a screen with something to add", async () => {
    await render(<TabHeader title="Group" />);
    expect(screen.queryByTestId("add-fab")).toBeNull();
    const onPress = jest.fn();
    await render(<TabHeader title="Directory" add={{ label: "Add member", onPress }} />);
    await fireEvent.press(screen.getByRole("button", { name: "Add member" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
