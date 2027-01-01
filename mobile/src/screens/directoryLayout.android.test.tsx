import { render, screen } from "@testing-library/react-native";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as ReactNative from "react-native";

import DirectoryTab from "@/app/(member)/g/[groupId]/directory/_layout";
import { DIRECTORY_TAB_PAGES } from "@/member/modePages";
import { palette } from "@/theme/palette";
import { LightPages } from "@/theme/useColors";
import { Text } from "@/ui/Text";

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

const TAB = join(__dirname, "../app/(member)/g/[groupId]/directory");

it("names only pages the tab has", () => {
  expect([...DIRECTORY_TAB_PAGES].filter((name) => !existsSync(join(TAB, `${name}.tsx`)))).toEqual([]);
});

it.each([
  ...[...DIRECTORY_TAB_PAGES].map((name) => [name, palette.dark] as const),
  ["add-member", palette.light],
  ["edit-member/[personId]", palette.light],
] as const)("draws %s in its own colors on a dark phone, ground and words both", async (name, { espresso, paper }) => {
  jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("dark");
  await render(
    <LightPages>
      <DirectoryTab />
    </LightPages>,
  );
  const { screenLayout, screenOptions } = mockStack.mock.lastCall![0];
  const route = { route: { name } };
  await render(<LightPages>{screenLayout({ ...route, children: <Text>Words</Text> })}</LightPages>);
  expect(screen.getByText("Words")).toHaveStyle({ color: espresso });
  expect(screenOptions(route)).toMatchObject({ contentStyle: { backgroundColor: paper }, headerStyle: { backgroundColor: palette.dark.paper } });
});
