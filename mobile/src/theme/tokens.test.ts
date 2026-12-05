import { palette, type ColorToken } from "./palette";
import { colors } from "./tokens";

it("makes every color one that switches with the phone's setting", () => {
  for (const token of Object.keys(palette.light) as ColorToken[]) {
    expect(colors[token]).toEqual({ dynamic: { light: palette.light[token], dark: palette.dark[token] } });
  }
  expect(Object.keys(colors).sort()).toEqual(Object.keys(palette.light).sort());
});
