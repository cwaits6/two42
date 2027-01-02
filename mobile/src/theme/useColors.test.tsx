import { renderHook } from "@testing-library/react-native";

import { colors } from "./tokens";
import { LightPages, ModePages, useColors } from "./useColors";

it("answers the dynamic tokens themselves on iPhone, inside LightPages and ModePages too", async () => {
  expect((await renderHook(() => useColors())).result.current).toBe(colors);
  expect((await renderHook(() => useColors(), { wrapper: LightPages })).result.current).toBe(colors);
  expect((await renderHook(() => useColors(), { wrapper: ModePages })).result.current).toBe(colors);
});
