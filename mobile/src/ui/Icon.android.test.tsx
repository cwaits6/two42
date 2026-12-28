import { act, render, screen } from "@testing-library/react-native";
import { Dimensions, type ViewStyle } from "react-native";

import { Icon, ICONS, type IconName } from "./Icon";

type Drawn = { name: unknown; size: number; tintColor: string; style: ViewStyle };

let mockDrawn: Drawn;
jest.mock("expo-symbols", () => ({
  SymbolView: (props: Drawn) => {
    mockDrawn = props;
    return null;
  },
}));
jest.mock("./toolbarImages", () => {
  // Read as the icons load, so it is set before them.
  jest.requireActual("react-native").Platform.OS = "android";
  return { TOOLBAR_IMAGES: {}, drawnImageLost: () => false };
});

// How many points Android 14 and later draw each text size at, from its FontScaleConverterFactory.
const TEXT = [0, 8, 10, 12, 14, 18, 20, 24, 30, 100];
const ANDROID_14: Record<number, number[]> = {
  1.15: [0, 9.2, 11.5, 13.8, 16.4, 19.8, 21.8, 25.2, 30, 100],
  1.3: [0, 10.4, 13, 15.6, 18.8, 21.6, 23.6, 26.4, 30, 100],
  1.5: [0, 12, 15, 18, 22, 24, 26, 28, 30, 100],
  1.8: [0, 14.4, 18, 21.6, 24.4, 27.6, 30.8, 32.8, 34.8, 100],
  2: [0, 16, 20, 24, 26, 30, 34, 36, 38, 100],
};

function android14(text: number, fontScale: number): number {
  const table = ANDROID_14[fontScale];
  if (!table) return text * fontScale;
  const above = TEXT.findIndex((size) => size >= text);
  if (above <= 0) return 0;
  const along = (text - TEXT[above - 1]) / (TEXT[above] - TEXT[above - 1]);
  return table[above - 1] + along * (table[above] - table[above - 1]);
}
const android13 = (text: number, fontScale: number) => text * fontScale;

function setFontScale(fontScale: number) {
  const window = { width: 360, height: 640, scale: 2, fontScale };
  Dimensions.set({ window, screen: window });
}

/** The size the symbol and the view it is drawn in end up at on the phone. */
function shown(grow: typeof android14, fontScale: number) {
  const { width, transform } = mockDrawn.style;
  const [{ scale }] = transform as [{ scale: number }];
  return { symbol: grow(mockDrawn.size, fontScale) * scale, inner: (width as number) * scale };
}

const sizes = [12, 16, 22, 24, 40, 56];
const scales = [0.85, 1, 1.15, 1.3, 1.5, 1.8, 2];

afterEach(() => setFontScale(1));

describe.each([
  ["Android 13", android13],
  ["Android 14", android14],
])("on %s", (_version, grow) => {
  it.each(scales.flatMap((scale) => sizes.map((size) => [size, scale])))("fills a %s point box at %s times the text size", async (size, fontScale) => {
    setFontScale(fontScale);
    await render(<Icon name="bell" size={size} tintColor="red" />);
    const { symbol, inner } = shown(grow, fontScale);
    expect(symbol).toBeCloseTo(size);
    expect(inner).toBeCloseTo(size);
    expect(screen.root).toHaveStyle({ width: size, height: size, alignItems: "center", justifyContent: "center" });
    expect(mockDrawn.tintColor).toBe("red");
  });
});

it.each(Object.keys(ICONS) as IconName[])("draws %s with its own symbols", async (name) => {
  await render(<Icon name={name} />);
  expect(mockDrawn.name).toEqual(ICONS[name]);
});

it("follows a change of the text size while it shows", async () => {
  setFontScale(1);
  await render(<Icon name="bell" size={24} />);
  expect(shown(android14, 1).symbol).toBeCloseTo(24);
  await act(async () => setFontScale(2));
  expect(shown(android14, 2).symbol).toBeCloseTo(24);
  expect(screen.root).toHaveStyle({ width: 24, height: 24 });
});

it("keeps the caller's style on the box", async () => {
  await render(<Icon name="bell" style={{ opacity: 0.5 }} />);
  expect(screen.root).toHaveStyle({ width: 24, height: 24, opacity: 0.5 });
});
