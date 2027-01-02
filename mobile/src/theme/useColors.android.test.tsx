import { render, renderHook, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { Text } from "@/ui/Text";

import { palette } from "./palette";
import { LightPages, ModePages, useColors } from "./useColors.android";

jest.mock("./useColors", () => jest.requireActual("./useColors.android"));

const mode = jest.spyOn(ReactNative, "useColorScheme");

describe("useColors on Android", () => {
  it("answers the mode's plain values, and follows a switch while the page is open", async () => {
    mode.mockReturnValue("light");
    const { result, rerender } = await renderHook(() => useColors());
    expect(result.current).toBe(palette.light);
    mode.mockReturnValue("dark");
    await rerender({});
    expect(result.current).toBe(palette.dark);
  });

  it("keeps a page that is not laid out for dark yet, and the shared controls on it, light", async () => {
    mode.mockReturnValue("dark");
    await render(
      <>
        <Text>Dark</Text>
        <LightPages>
          <Text>Light</Text>
          <ModePages>
            <Text>Dark again</Text>
          </ModePages>
        </LightPages>
      </>,
    );
    expect(screen.getByText("Dark")).toHaveStyle({ color: palette.dark.espresso });
    expect(screen.getByText("Light")).toHaveStyle({ color: palette.light.espresso });
    expect(screen.getByText("Dark again")).toHaveStyle({ color: palette.dark.espresso });
  });
});
