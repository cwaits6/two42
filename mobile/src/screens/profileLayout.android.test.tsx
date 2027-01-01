import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import * as ReactNative from "react-native";

import ProfileStack from "@/app/(member)/profile/_layout";
import { palette } from "@/theme/palette";

const PROFILE = join(__dirname, "../app/(member)/profile");
const mockRoutes = readdirSync(PROFILE, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== "_layout.tsx")
  .map((entry) => relative(PROFILE, join(entry.parentPath, entry.name)).replace(/\.tsx$/, ""));

type Page = { route: { name: string } };
type Props = {
  screenOptions: (page: Page) => { contentStyle?: object };
  screenLayout: (page: Page & { children: ReactElement }) => ReactElement;
};

const mockGrounds: Record<string, object | undefined> = {};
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
    mockRoutes.map((name) => {
      mockGrounds[name] = screenOptions({ route: { name } }).contentStyle;
      return <View key={name}>{screenLayout({ route: { name }, children: <Text>{name}</Text> })}</View>;
    });
  return { Stack: Object.assign(Stack, { Screen: () => null }), Redirect: () => null };
});
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ viewer: {} }) }));

it("draws every church admin page in the phone's mode, and every other profile page light, ground and controls both", async () => {
  jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("dark");
  await render(<ProfileStack />);
  expect(mockRoutes).toEqual(expect.arrayContaining(["index", "settings", "admin/index", "admin/members/[id]"]));
  for (const name of mockRoutes) {
    const { espresso, paper } = name.startsWith("admin/") ? palette.dark : palette.light;
    expect([name, ReactNative.StyleSheet.flatten(screen.getByText(name).props.style).color]).toEqual([name, espresso]);
    expect([name, mockGrounds[name]]).toEqual([name, { backgroundColor: paper }]);
  }
});
