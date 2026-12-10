// The dark palette lives in app/globals.css as literals, so nothing but this
// test ties each pair the site draws to the contrast floors in DESIGN.md, or
// the web's dark values to the iPhone app's.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/contrast";

const TEXT_FLOOR = 4.5;
const GRAPHIC_FLOOR = 3;

const css = readFileSync("app/globals.css", "utf8");

function block(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`${selector} is not declared in app/globals.css`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

const light = block(":root");
const darkOnly = block("html.dark");
/** A token's value in dark mode: its own, or the light one it leaves alone. */
const dark = (name: string): string => {
  const value = darkOnly.get(name) ?? light.get(name);
  if (!value || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error(`${name} is not a 6-digit hex in dark mode`);
  return value;
};

const composite = (over: string, under: string, alpha: number): string => {
  const o = parseInt(over.slice(1), 16);
  const u = parseInt(under.slice(1), 16);
  const channel = (shift: number) =>
    Math.round(((o >> shift) & 0xff) * alpha + ((u >> shift) & 0xff) * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(16)}${channel(8)}${channel(0)}`;
};

const GROUNDS = ["--background", "--card", "--popover", "--muted", "--brand-warm", "--sidebar"];
const TEXT = [
  "--foreground",
  "--card-foreground",
  "--popover-foreground",
  "--muted-foreground",
  "--sidebar-foreground",
  "--destructive",
  "--brand-primary-text",
  "--brand-accent-text",
];

describe("dark mode tokens in app/globals.css", () => {
  it.each(TEXT)("%s holds 4.5:1 on every dark ground", (text) => {
    for (const ground of GROUNDS) {
      expect(contrastRatio(dark(text), dark(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
  });

  it.each([
    ["--foreground", "--brand-bg-light"],
    ["--muted-foreground", "--brand-bg-light"],
    ["--brand-primary-text", "--brand-bg-light"],
    ["--brand-accent-text", "--brand-bg-light"],
    ["--secondary-foreground", "--secondary"],
    ["--foreground", "--secondary"],
    ["--primary-foreground", "--primary"],
    ["--accent-foreground", "--accent"],
    ["--destructive-foreground", "--destructive"],
  ])("%s holds 4.5:1 on %s", (text, ground) => {
    expect(contrastRatio(dark(text), dark(ground))).toBeGreaterThanOrEqual(TEXT_FLOOR);
  });

  // The tints the components draw: bg-destructive/10 and /20, bg-primary/10 and /20.
  it.each([
    ["--destructive", "--destructive", 0.1],
    ["--destructive", "--destructive", 0.2],
    ["--foreground", "--destructive", 0.2],
    ["--brand-primary-text", "--primary", 0.1],
    ["--brand-primary-text", "--primary", 0.2],
    ["--foreground", "--primary", 0.2],
  ] as const)("%s holds 4.5:1 on a tint of %s at %s", (text, tint, alpha) => {
    for (const ground of ["--background", "--card"]) {
      const tinted = composite(dark(tint), dark(ground), alpha);
      expect(contrastRatio(dark(text), tinted), `on ${ground}`).toBeGreaterThanOrEqual(TEXT_FLOOR);
    }
  });

  it.each(["--input", "--primary", "--ring", "--brand-accent", "--brand-success", "--brand-primary-light"])(
    "%s, drawn as an edge or an icon, holds 3:1 on every dark ground",
    (graphic) => {
      for (const ground of GROUNDS) {
        expect(contrastRatio(dark(graphic), dark(ground)), `${graphic} on ${ground}`).toBeGreaterThanOrEqual(
          GRAPHIC_FLOOR,
        );
      }
    },
  );

  it("declares the dark color scheme, so native controls and scrollbars follow", () => {
    expect(css).toMatch(/html\.dark \{\s*color-scheme: dark;/);
  });

  it("uses the iPhone app's dark values where the two share a token", () => {
    const source = readFileSync("mobile/src/theme/palette.ts", "utf8");
    const body = source.slice(source.indexOf("const dark:"), source.indexOf("export const palette"));
    const phone = new Map([...body.matchAll(/(\w+):\s*"(#[0-9A-Fa-f]{6})"/g)].map(([, name, hex]) => [name, hex]));
    const shared: [string, string][] = [
      ["--background", "paper"],
      ["--card", "card"],
      ["--popover", "card"],
      ["--muted", "panel"],
      ["--brand-warm", "panel"],
      ["--foreground", "espresso"],
      ["--muted-foreground", "muted"],
      ["--secondary", "clayTint"],
      ["--secondary-foreground", "clayDeep"],
      ["--input", "hairline"],
      ["--destructive", "danger"],
      ["--destructive-foreground", "onEspresso"],
      ["--primary", "clay"],
      ["--brand-accent", "marigold"],
      ["--brand-primary-text", "clayText"],
      ["--brand-accent-text", "marigoldText"],
      ["--brand-success", "success"],
    ];
    expect(phone.size).toBeGreaterThan(15);
    for (const [token, name] of shared) {
      expect(dark(token).toUpperCase(), `${token} is the app's ${name}`).toBe(phone.get(name));
    }
  });
});
