import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import * as ReactNative from "react-native";
import type { ViewStyle } from "react-native";

import ProfileStack from "@/app/(member)/profile/_layout";
import { palette } from "@/theme/palette";

const PROFILE = join(__dirname, "../app/(member)/profile");
const mockRoutes = readdirSync(PROFILE, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== "_layout.tsx")
  .map((entry) => relative(PROFILE, join(entry.parentPath, entry.name)).replace(/\.tsx$/, ""));

type Page = { route: { name: string } };
type Props = {
  screenOptions: { contentStyle: ViewStyle };
  screenLayout: (page: Page & { children: ReactElement }) => ReactElement;
};

jest.mock("@/theme/tokens", () => {
  // Read as the module loads, so it is set before any other file reads a token.
  jest.requireActual("react-native").Platform.OS = "android";
  return jest.requireActual("@/theme/tokens");
});
jest.mock("@/theme/useColors", () => jest.requireActual("@/theme/useColors.android"));
jest.mock("expo-router", () => {
  const { View } = jest.requireActual("react-native");
  const { Text } = jest.requireActual("@/ui/Text");
  // Every page at once, each in the options and layout the navigator would give it.
  const Stack = ({ screenOptions, screenLayout }: Props) =>
    mockRoutes.map((name) => (
      <View key={name} style={screenOptions.contentStyle}>
        {screenLayout({ route: { name }, children: <Text>{name}</Text> })}
      </View>
    ));
  return { Stack: Object.assign(Stack, { Screen: () => null }), Redirect: () => null };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: {} }) }));

const STILL_LIGHT = ["add-group", "export-messages", "find-a-group", "messages-backup"];

it("draws the profile pages in the phone's mode, and only those not laid out for dark yet light, ground and words both", async () => {
  jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("dark");
  await render(<ProfileStack />);
  expect(mockRoutes).toEqual(expect.arrayContaining(["index", "settings", "household-member/[id]", "admin/index", ...STILL_LIGHT]));
  for (const name of mockRoutes) {
    const light = STILL_LIGHT.includes(name) || name.startsWith("admin/");
    const { espresso, paper } = light ? palette.light : palette.dark;
    const words = screen.getByText(name);
    expect([name, ReactNative.StyleSheet.flatten(words.props.style).color]).toEqual([name, espresso]);
    expect([name, ReactNative.StyleSheet.flatten(words.parent!.props.style).backgroundColor]).toEqual([name, paper]);
  }
});
