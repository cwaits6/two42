import { act, screen } from "@testing-library/react-native";
import { router, Stack } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { Appearance, View } from "react-native";

import { palette } from "@/theme/palette";
import { type } from "@/theme/tokens";

import { BarTitle } from "./BarTitle";
import { FormTitle } from "./FormTitle.android";

// React Native's Jest setup replaces this with a function that has no hook, which hides a hook the router would run as its own.
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => jest.requireActual("react-native/Libraries/Utilities/useColorScheme"));

let mockFontScale = 1;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 640, scale: 2, fontScale: mockFontScale }),
}));

const routes = {
  _layout: () => (
    <Stack>
      <Stack.Screen name="form" options={{ title: "Add label" }} />
    </Stack>
  ),
  index: () => <View />,
  form: () => <FormTitle title="Add label" />,
  direct: () => <Stack.Screen options={{ title: "Add label", headerTitle: BarTitle }} />,
};
const headings = () => screen.queryAllByRole("header", { name: "Add label" });

beforeEach(() => {
  mockFontScale = 1;
});

describe.each(["/form", "/direct"])("a page at %s in the router's own stack", (path) => {
  it("opens from a link", async () => {
    await renderRouter(routes, { initialUrl: path });
    expect(screen).toHavePathname(path);
    expect(headings()).toHaveLength(1);
  });

  it("opens from the page before it", async () => {
    await renderRouter(routes, { initialUrl: "/" });
    await act(async () => router.push(path as never));
    expect(screen).toHavePathname(path);
    expect(headings()).toHaveLength(1);
  });
});

it("moves between the bar and the page when the text size changes while the page is open", async () => {
  await renderRouter(routes, { initialUrl: "/form" });
  expect(headings()[0]).toHaveStyle({ color: palette.light.espresso, fontSize: 20 });
  for (const [fontScale, fontSize] of [[2, type.title.fontSize], [1, 20]]) {
    mockFontScale = fontScale;
    // Any redraw reads the new size; the phone sends this one with it.
    await act(async () => router.setParams({ size: String(fontScale) }));
    expect(headings()).toHaveLength(1);
    expect(headings()[0]).toHaveStyle({ fontSize });
  }
});

it("follows the mode while the page is open", async () => {
  const mode = jest.spyOn(Appearance, "getColorScheme").mockReturnValue("light");
  let changed = () => {};
  jest.spyOn(Appearance, "addChangeListener").mockImplementation((listener) => {
    changed = () => listener({ colorScheme: "dark" });
    return { remove: () => {} } as ReturnType<typeof Appearance.addChangeListener>;
  });
  await renderRouter(routes, { initialUrl: "/form" });
  expect(headings()[0]).toHaveStyle({ color: palette.light.espresso });
  mode.mockReturnValue("dark");
  await act(async () => changed());
  expect(headings()[0]).toHaveStyle({ color: palette.dark.espresso });
});
