import { contrastPairs, contrastRatio, GROUNDS, palette, type ColorToken } from "./palette";

const tokens = Object.keys(palette.light) as ColorToken[];

it("gives every color a light and a dark value", () => {
  expect(Object.keys(palette.dark).sort()).toEqual([...tokens].sort());
});

it("keeps the light values the web's palette", () => {
  expect(palette.light).toMatchObject({
    clay: "#B85C38",
    clayText: "#8A4227",
    marigold: "#E8A33D",
    espresso: "#2A211A",
    paper: "#F4EEE2",
    card: "#FBF7F0",
    muted: "#5C5044",
    hairline: "#DED3C3",
    danger: "#B42318",
    success: "#2F6E45",
  });
});

it("keeps Clay and Marigold the same fills in dark", () => {
  for (const fill of ["clay", "clayPressed", "marigold"] as const) expect(palette.dark[fill]).toBe(palette.light[fill]);
});

it("uses warm dark grounds: none pure black, each with more red than green than blue", () => {
  for (const ground of GROUNDS) {
    const hex = palette.dark[ground];
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    expect(hex).not.toBe("#000000");
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(contrastRatio(hex, "#000000")).toBeLessThan(1.5);
  }
});

it("does not get dark by swapping the light text and ground values", () => {
  expect(palette.dark.paper).not.toBe(palette.light.espresso);
});

it("measures the ratio the standard defines", () => {
  expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
  expect(contrastRatio("#FFFFFF", "#B85C38")).toBeCloseTo(4.54, 2);
});

describe("contrast in dark", () => {
  it.each(contrastPairs.map((pair) => [pair.fore, pair.ground, pair.floor] as const))(
    "%s on %s is at least %s:1",
    (fore, ground, floor) => {
      expect(contrastRatio(palette.dark[fore], palette.dark[ground])).toBeGreaterThanOrEqual(floor);
    },
  );

  it("covers every text color on every ground", () => {
    for (const fore of ["espresso", "subtle", "muted", "clayText", "marigoldText", "danger", "success"] as const) {
      for (const ground of GROUNDS) {
        expect(contrastPairs).toContainEqual(expect.objectContaining({ fore, ground }));
      }
    }
  });
});
