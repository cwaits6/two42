import { render, renderHook, screen } from "@testing-library/react-native";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import * as ReactNative from "react-native";

import HomeTab from "@/app/(member)/g/[groupId]/(home)/_layout";
import DirectoryTab from "@/app/(member)/g/[groupId]/directory/_layout";
import GroupTab from "@/app/(member)/g/[groupId]/group/_layout";
import { palette } from "@/theme/palette";
import { LightPages } from "@/theme/useColors";
import { stackOptions } from "@/ui/stackOptions";
import { Text } from "@/ui/Text";

import { MODE_PAGES, modePageLayout, useTabStackOptions } from "./modePages";

const mockStack = jest.fn();
jest.mock("expo-router", () => ({
  Stack: Object.assign(
    (props: object) => {
      mockStack(props);
      return null;
    },
    { Screen: () => null },
  ),
}));
jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));

const mode = jest.spyOn(ReactNative, "useColorScheme");
const GROUP = join(__dirname, "..", "app", "(member)", "g", "[groupId]");

/** The names the tab stacks give their pages: each file's path in its tab, and each folder with a stack of its own. */
function routes(tab: string, dir = join(GROUP, tab)): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const name = relative(join(GROUP, tab), path);
    return entry.isDirectory() ? [name, ...routes(tab, path)] : [name.replace(/\.tsx$/, "")];
  });
}

it("names only pages the tabs have", () => {
  const known = new Set(["group", "directory", "(home)"].flatMap((tab) => routes(tab)));
  expect([...MODE_PAGES].filter((name) => !known.has(name))).toEqual([]);
});

it("covers every page of Group settings", () => {
  const settings = routes("group").filter((name) => name.startsWith("settings/"));
  expect(settings.filter((name) => !MODE_PAGES.has(name))).toEqual([]);
});

it("covers the leader pages of the other tabs", () => {
  const pages = [
    ...["about-edit", "add-member", "add-without-account", "edit-member/[personId]", "label-members", "label-choices"],
    ...["invite-member/[personId]", "link-account/[personId]"],
    ...["announcements/new", "announcements/edit/[id]", "announcements/drafts"],
  ];
  expect(pages.filter((name) => !MODE_PAGES.has(name))).toEqual([]);
});

it.each([
  ["group", GroupTab],
  ["directory", DirectoryTab],
  ["(home)", HomeTab],
])("gives the %s tab's stack the mode's pages and ground", async (_tab, Tab) => {
  mode.mockReturnValue("dark");
  await render(<Tab />);
  const { screenLayout, screenOptions } = mockStack.mock.lastCall![0];
  expect(screenLayout).toBe(modePageLayout);
  expect(screenOptions({ route: { name: "settings/teams" } })).toMatchObject({ contentStyle: { backgroundColor: palette.dark.paper } });
});

it.each([
  ["settings/teams", palette.dark],
  ["serving/team-settings", palette.light],
])("draws %s in its own colors in dark mode, ground included", async (name, colors) => {
  mode.mockReturnValue("dark");
  const route = { route: { name } };
  await render(<LightPages>{modePageLayout({ ...route, children: <Text>Words</Text> })}</LightPages>);
  expect(screen.getByText("Words")).toHaveStyle({ color: colors.espresso });
  const { result } = await renderHook(() => useTabStackOptions(), { wrapper: LightPages });
  const options = (result.current as unknown as (props: typeof route) => object)(route);
  expect(options).toMatchObject({ contentStyle: { backgroundColor: colors.paper }, headerStyle: { backgroundColor: palette.dark.paper } });
});

it("gives the iPhone's tabs the options every stack has", async () => {
  mode.mockReturnValue("dark");
  ReactNative.Platform.OS = "ios";
  try {
    const { result } = await renderHook(() => useTabStackOptions());
    expect(result.current).toEqual({ ...stackOptions, headerUserInterfaceStyle: "dark", statusBarStyle: "light" });
  } finally {
    ReactNative.Platform.OS = "android";
  }
});
