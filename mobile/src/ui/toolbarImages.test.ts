import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ICONS, TOOLBAR_ICON_NAMES, type ToolbarIconName } from "./Icon";

const { vectorDrawable, ASSETS } = jest.requireActual("../../scripts/toolbar-icons.js") as { vectorDrawable: (symbol: string) => string; ASSETS: string };

// Jest gives every image file the same value, so the table's rows are read from its source.
const ROWS = new Map(
  [...readFileSync(join(__dirname, "toolbarImages.android.ts"), "utf8").matchAll(/^ {2}(\w+): require\("\.\.\/\.\.\/assets\/toolbar\/(\w+)\.xml"\),$/gm)].map(
    ([, name, file]) => [name, file] as const,
  ),
);

describe("the toolbar images that ship in the Android app", () => {
  it("has a row for every toolbar icon, naming the image of that icon's Material Symbol", () => {
    expect(Object.fromEntries(ROWS)).toEqual(Object.fromEntries(TOOLBAR_ICON_NAMES.map((name) => [name, ICONS[name].android])));
  });

  it.each(TOOLBAR_ICON_NAMES.map((name) => [name, ICONS[name as ToolbarIconName].android]))(
    "ships %s as the outline the installed font draws for %s",
    (_name, symbol) => {
      const shipped = readFileSync(join(ASSETS, `${symbol}.xml`), "utf8");
      expect(shipped).toBe(vectorDrawable(symbol));
      expect(shipped).toMatch(/android:pathData="M[^"]{20,}"/);
    },
  );

  it("holds no image that no toolbar icon uses", () => {
    expect(readdirSync(ASSETS).sort()).toEqual(TOOLBAR_ICON_NAMES.map((name) => `${ICONS[name].android}.xml`).sort());
  });

  it("places an outline as the drawn icon is placed: full width, in a line one em tall", () => {
    const more = vectorDrawable("more_horiz");
    expect(more).toContain('android:width="24dp"');
    expect(more).toContain('android:height="24dp"');
    expect(more).toContain('android:viewportWidth="960"');
    expect(more).toContain('android:viewportHeight="960"');
    // The three dots sit on the middle of the line.
    expect(more).toContain("M240 560Q207 560");
  });

  it("refuses a name the font has no symbol for", () => {
    expect(() => vectorDrawable("not_a_symbol")).toThrow(/not a Material Symbol/);
  });
});
