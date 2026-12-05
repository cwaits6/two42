import { renderHook } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "./palette";
import { useScheme } from "./useScheme";

const phoneSetting = jest.spyOn(ReactNative, "useColorScheme");

it("follows the phone's setting while the app is open", async () => {
  phoneSetting.mockReturnValue("light");
  const { result, rerender } = await renderHook(() => useScheme());
  expect(result.current).toEqual({ scheme: "light", values: palette.light });

  phoneSetting.mockReturnValue("dark");
  await rerender({});
  expect(result.current).toEqual({ scheme: "dark", values: palette.dark });
});

it("is light when the phone reports no setting", async () => {
  phoneSetting.mockReturnValue(null);
  const { result } = await renderHook(() => useScheme());
  expect(result.current.scheme).toBe("light");
});
