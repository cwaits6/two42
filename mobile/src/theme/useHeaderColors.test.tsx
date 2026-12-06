import { renderHook } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "./palette";
import { useHeaderColors } from "./useHeaderColors";

const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");

const expected = (scheme: "light" | "dark") => ({
  text: palette[scheme].espresso,
  onTile: palette[scheme].white,
  initials: palette[scheme].clayDeep,
  initialsFill: palette[scheme].clayTint,
});

it("gives header text the light values in light", async () => {
  phoneSetting.mockReturnValue("light");
  const { result } = await renderHook(() => useHeaderColors());
  expect(result.current).toEqual(expected("light"));
});

it("changes to the dark values when the phone switches while the app is open", async () => {
  phoneSetting.mockReturnValue("light");
  const { result, rerender } = await renderHook(() => useHeaderColors());
  phoneSetting.mockReturnValue("dark");
  await rerender({});
  expect(result.current).toEqual(expected("dark"));
  expect(result.current.text).not.toBe(palette.light.espresso);
});
