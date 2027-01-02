import { renderHook } from "@testing-library/react-native";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import * as ReactNative from "react-native";

import { palette } from "@/theme/palette";
import { colors } from "@/theme/tokens";

import { stackOptions, useStackOptions } from "./stackOptions";

const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");

it("sets no header background, so the system draws the header and content scrolls under it", () => {
  expect(stackOptions).not.toHaveProperty("headerStyle");
  expect(stackOptions).not.toHaveProperty("headerTransparent", false);
});

it("colors the title, the header buttons and the page with tokens that have a dark value", () => {
  expect(stackOptions.headerTitleStyle).toMatchObject({ color: colors.espresso });
  expect(stackOptions.headerTintColor).toBe(colors.clayText);
  expect(stackOptions.contentStyle).toEqual({ backgroundColor: colors.paper });
  expect(colors.espresso).toHaveProperty("dynamic.dark");
});

describe("useStackOptions", () => {
  it("gives the header and the status bar the mode the app is in, and follows a switch while the app is open", async () => {
    phoneSetting.mockReturnValue("light");
    const { result, rerender } = await renderHook(() => useStackOptions());
    expect(result.current).toEqual({ ...stackOptions, headerUserInterfaceStyle: "light", statusBarStyle: "dark" });

    phoneSetting.mockReturnValue("dark");
    await rerender({});
    expect(result.current).toEqual({ ...stackOptions, headerUserInterfaceStyle: "dark", statusBarStyle: "light" });
  });

  it("gives Android's top bar this mode's plain colors, since its color tokens are light only", async () => {
    const os = ReactNative.Platform.OS;
    ReactNative.Platform.OS = "android";
    try {
      phoneSetting.mockReturnValue("dark");
      const { result } = await renderHook(() => useStackOptions());
      expect(result.current).toMatchObject({
        headerStyle: { backgroundColor: palette.dark.paper },
        headerTitleStyle: { color: palette.dark.espresso },
        headerTintColor: palette.dark.clayText,
        statusBarStyle: "light",
      });
    } finally {
      ReactNative.Platform.OS = os;
    }
  });

  it("fixes the back button menu setting on Android, where a change as a screen closes crashes the app", async () => {
    const os = ReactNative.Platform.OS;
    ReactNative.Platform.OS = "android";
    try {
      const { result } = await renderHook(() => useStackOptions());
      expect(result.current.headerBackButtonMenuEnabled).toBe(false);
    } finally {
      ReactNative.Platform.OS = os;
    }
  });

  it("is light when the phone reports no setting", async () => {
    phoneSetting.mockReturnValue(null);
    const { result } = await renderHook(() => useStackOptions());
    expect(result.current.headerUserInterfaceStyle).toBe("light");
  });
});

const APP = join(__dirname, "..", "app");

function layouts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return layouts(path);
    return entry.name === "_layout.tsx" ? [path] : [];
  });
}

it("has no stack that passes the options without the phone's setting", () => {
  const stacks = layouts(APP).filter((path) => /<Stack[\s>]/.test(readFileSync(path, "utf8")));
  expect(stacks.length).toBeGreaterThan(0);
  const pinned = stacks
    .filter((path) => {
      const source = readFileSync(path, "utf8");
      const opened = source.match(/<Stack[\s>]/g) ?? [];
      const following = source.match(/<Stack screenOptions=\{options\}/g) ?? [];
      return opened.length !== following.length || !/const options = use(Tab)?StackOptions\((DIRECTORY_TAB_PAGES)?\);/.test(source);
    })
    .map((path) => relative(APP, path));
  expect(pinned).toEqual([]);
});
