import { colors } from "@/theme/tokens";

import { stackOptions } from "./stackOptions";

it("sets no header background, so the system draws the header and content scrolls under it", () => {
  expect(stackOptions).not.toHaveProperty("headerStyle");
  expect(stackOptions).not.toHaveProperty("headerTransparent", false);
});

it("colors the title, the header buttons and the page with tokens that have a dark value", () => {
  expect(stackOptions.headerTitleStyle).toMatchObject({ color: colors.espresso });
  expect(stackOptions.headerTintColor).toBe(colors.clayText);
  expect(stackOptions.contentStyle).toEqual({ backgroundColor: colors.paper });
  expect(colors.espresso).toHaveProperty("dynamic.dark");
});
