import { renderHook } from "@testing-library/react-native";

import { colors } from "./tokens";
import { LightPages, useColors } from "./useColors";

it("answers the dynamic tokens themselves on iPhone, inside LightPages too", async () => {
  expect((await renderHook(() => useColors())).result.current).toBe(colors);
  expect((await renderHook(() => useColors(), { wrapper: LightPages })).result.current).toBe(colors);
});
