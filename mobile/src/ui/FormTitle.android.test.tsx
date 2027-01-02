import { render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";
import type { ReactElement } from "react";

import { palette } from "@/theme/palette";

import { FormTitle } from "./FormTitle.android";

let mockTitle: (props: { children: string }) => ReactElement | null;
let mockFontScale = 1;
jest.mock("expo-router", () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle: typeof mockTitle } }) => {
      mockTitle = options.headerTitle;
      return null;
    },
  },
}));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 360, height: 640, scale: 2, fontScale: mockFontScale }),
}));

const mode = jest.spyOn(ReactNative, "useColorScheme").mockReturnValue("light");
const headings = () => screen.queryAllByRole("header", { name: "Add label" });

it.each([1, 1.3])("keeps the title in the top bar at %s times the text size", async (fontScale) => {
  mockFontScale = fontScale;
  await render(<FormTitle title="Add label" />);
  expect(headings()).toHaveLength(0);
  mode.mockReturnValue("dark");
  await render(mockTitle({ children: "Add label" })!);
  expect(headings()).toHaveLength(1);
});

it.each([1.35, 2])("moves it onto the page at %s times, where the buttons grow into it", async (fontScale) => {
  mockFontScale = fontScale;
  await render(<FormTitle title="Add label" />);
  expect(headings()).toHaveLength(1);
  expect(mockTitle({ children: "Add label" })).toBeNull();
});

it("follows the mode in the top bar, which does so over a page that is still light", async () => {
  mockFontScale = 1;
  mode.mockReturnValue("dark");
  await render(<FormTitle title="Add label" />);
  const Title = mockTitle;
  await render(<Title>Add label</Title>);
  expect(headings()[0]).toHaveStyle({ color: palette.dark.espresso });
});
