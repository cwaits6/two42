import { render, renderHook, screen } from "@testing-library/react-native";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactElement } from "react";
import * as ReactNative from "react-native";

import HomeTab from "@/app/(member)/g/[groupId]/(home)/_layout";
import CalendarTab from "@/app/(member)/g/[groupId]/calendar/_layout";
import DirectoryTab from "@/app/(member)/g/[groupId]/directory/_layout";
import { palette } from "@/theme/palette";
import { LightPages } from "@/theme/useColors";
import { stackOptions } from "@/ui/stackOptions";
import { Text } from "@/ui/Text";

import { CALENDAR_TAB_PAGES, MODE_PAGES, modePageLayoutWith, useTabStackOptions } from "./modePages";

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

it("covers every page of the Calendar tab", () => {
  const folders = ["edit", "in", "in/[inGroupId]"];
  const pages = routes("calendar").filter((name) => name !== "_layout" && !folders.includes(name));
  expect(pages.sort()).toEqual([...CALENDAR_TAB_PAGES].sort());
});

/** What the tab's stack draws a route of that name in, in dark mode: the words and the ground under the page. */
async function drawnIn(Tab: () => ReactElement, name: string) {
  mode.mockReturnValue("dark");
  await render(
    <LightPages>
      <Tab />
    </LightPages>,
  );
  const { screenLayout, screenOptions } = mockStack.mock.lastCall![0];
  const route = { route: { name } };
  const options = typeof screenOptions === "function" ? screenOptions(route) : screenOptions;
  await render(<LightPages>{screenLayout ? screenLayout({ ...route, children: <Text>Words</Text> }) : <Text>Words</Text>}</LightPages>);
  const words = ReactNative.StyleSheet.flatten(screen.getByText("Words").props.style).color;
  return { words, ground: options.contentStyle.backgroundColor, bar: options.headerStyle.backgroundColor };
}

const DARK = { words: palette.dark.espresso, ground: palette.dark.paper, bar: palette.dark.paper };
const LIGHT = { words: palette.light.espresso, ground: palette.light.paper, bar: palette.dark.paper };

it.each<[string, () => ReactElement, string, object]>([
  ["Home", HomeTab, "index", DARK],
  ["an announcement", HomeTab, "announcements/[id]", DARK],
  ["an event opened from Home", HomeTab, "in/[inGroupId]/event/[eventId]", DARK],
  ["Add event from Home", HomeTab, "add-event", DARK],
  ["the Calendar tab's first page", CalendarTab, "index", DARK],
  ["an event", CalendarTab, "[eventId]", DARK],
  ["a lesson opened from Home", HomeTab, "lessons/[id]", LIGHT],
  ["Directory", DirectoryTab, "index", LIGHT],
])("draws %s in its own colors in dark mode, ground included", async (_page, Tab, name, colors) => {
  expect(await drawnIn(Tab, name)).toEqual(colors);
});

it("gives one stack's own pages to no other", () => {
  const page = { route: { name: "index" }, children: <Text>Words</Text> };
  expect(modePageLayoutWith()(page)).toBe(page.children);
  expect(modePageLayoutWith(CALENDAR_TAB_PAGES)(page)).not.toBe(page.children);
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
