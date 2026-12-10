// The hover fill is derived from the validated accent, so it is never
// validated itself: these tests pin the derivation and the property that
// makes that safe. The tokens live in app/globals.css as literals, so nothing
// but a test ties them to the 4.5:1 floor this app promises for brand text.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACCENT_CONTRAST_MIN,
  ACCENT_CONTRAST_REFERENCE,
  DARK_ACCENT_GROUND,
  DARK_ACCENT_MIN,
  HEX,
  accentOnDark,
  contrastRatio,
  validateAccent,
} from "@/lib/contrast";

describe("brand text tokens in app/globals.css", () => {
  const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
  const hexTokens = new Map<string, string>();
  for (const [, name, hex] of css.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6});/g)) {
    if (!hexTokens.has(name)) hexTokens.set(name, hex);
  }
  const token = (name: string): string => {
    const hex = hexTokens.get(name);
    if (!hex) throw new Error(`${name} is not declared as a 6-digit hex in app/globals.css`);
    return hex;
  };

  // `over` composited at `alpha` onto `under`, the way a 10% background tint
  // or an sRGB color-mix renders.
  const composite = (over: string, under: string, alpha: number): string => {
    const o = parseInt(over.slice(1), 16);
    const u = parseInt(under.slice(1), 16);
    const channel = (shift: number) =>
      Math.round(((o >> shift) & 0xff) * alpha + ((u >> shift) & 0xff) * (1 - alpha))
        .toString(16)
        .padStart(2, "0");
    return `#${channel(16)}${channel(8)}${channel(0)}`;
  };

  const paper = token("--background");
  const card = token("--card");
  const warm = token("--brand-warm");
  const lightGrounds = { paper, card, warm };

  it.each([
    ["--brand-primary-text"],
    ["--brand-accent-text"],
    ["--destructive"],
  ])("%s holds 4.5:1 on Warm Paper, card, and brand-warm", (name) => {
    for (const ground of Object.values(lightGrounds)) {
      expect(contrastRatio(token(name), ground)).toBeGreaterThanOrEqual(ACCENT_CONTRAST_MIN);
    }
  });

  it("the destructive Button reads at rest on its 10% tint and on hover as white on the solid red", () => {
    const red = token("--destructive");
    for (const ground of Object.values(lightGrounds)) {
      expect(contrastRatio(red, composite(red, ground, 0.1))).toBeGreaterThanOrEqual(
        ACCENT_CONTRAST_MIN,
      );
    }
    expect(contrastRatio("#FFFFFF", red)).toBeGreaterThanOrEqual(ACCENT_CONTRAST_MIN);
  });

  describe("--primary-hover", () => {
    const declaration = css.match(
      /--primary-hover:\s*color-mix\(in srgb, var\(--primary\) (\d+)%, black\);/,
    );
    if (!declaration) {
      throw new Error("--primary-hover is not declared as a color-mix of --primary toward black");
    }
    const hoverOf = (accent: string) => composite(accent, "#000000", Number(declaration[1]) / 100);

    it("darkens Clay to the documented solid hover", () => {
      expect(hoverOf(token("--primary")).toUpperCase()).toBe("#A65332");
    });

    it("yields a hover at or above 4.5:1 with white text for an accent that only just passes", () => {
      // 4.5000006:1 against white — the closest 6-digit hex to the floor.
      const accent = "#7C7290";
      const solid = validateAccent(accent);
      expect(solid.ok).toBe(true);
      if (!solid.ok) return;
      expect(solid.ratio).toBeLessThan(4.51);

      expect(contrastRatio(hoverOf(accent), ACCENT_CONTRAST_REFERENCE)).toBeGreaterThanOrEqual(
        ACCENT_CONTRAST_MIN,
      );
    });

    it("never scores lower against white than the accent it came from", () => {
      for (const accent of ["#B85C38", "#7C7290", "#2563EB", "#000000", "#FFFFFF", "#808080"]) {
        expect(contrastRatio(hoverOf(accent), ACCENT_CONTRAST_REFERENCE)).toBeGreaterThanOrEqual(
          contrastRatio(accent, ACCENT_CONTRAST_REFERENCE),
        );
      }
    });
  });
});

describe("accentOnDark", () => {
  const WHITE = "#FFFFFF";
  const darkGrounds = ["#1C1611", "#261E18", DARK_ACCENT_GROUND];

  it("leaves an accent that already stands out on the dark grounds untouched", () => {
    expect(accentOnDark("#B85C38")).toBe("#B85C38");
    expect(accentOnDark("#b85c38")).toBe("#b85c38");
    expect(accentOnDark("#E8A33D")).toBe("#E8A33D");
  });

  // Black and navy are the darkest accents the write path accepts; #7C7290 sits on its floor.
  it.each(["#000000", "#0B1F3A", "#1B2A4A", "#3B1D5E", "#14532D", "#2563EB", "#7C7290", "#B85C38"])(
    "%s holds 3:1 on every dark ground and keeps white text at 4.5:1",
    (accent) => {
      expect(validateAccent(accent).ok).toBe(true);
      const shown = accentOnDark(accent);
      expect(shown).toMatch(HEX);
      for (const ground of darkGrounds) {
        expect(contrastRatio(shown, ground)).toBeGreaterThanOrEqual(DARK_ACCENT_MIN);
      }
      expect(contrastRatio(shown, WHITE)).toBeGreaterThanOrEqual(ACCENT_CONTRAST_MIN);
    },
  );

  it("lightens no further than the floor needs", () => {
    const shown = accentOnDark("#000000");
    expect(contrastRatio(shown, DARK_ACCENT_GROUND)).toBeLessThan(DARK_ACCENT_MIN + 0.1);
  });

  it("measures against the lightest ground the dark palette declares", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    const dark = css.slice(css.indexOf("html.dark {"));
    expect(dark).toContain(`--muted: ${DARK_ACCENT_GROUND};`);
    expect(dark).toContain(`--brand-warm: ${DARK_ACCENT_GROUND};`);
  });

  it("returns anything that is not a 6-digit hex untouched, for the caller to reject", () => {
    for (const raw of ["red", "#FFF", "#B85C38;} body{display:none", ""]) {
      expect(accentOnDark(raw)).toBe(raw);
    }
  });

  it("is what the root layout writes for dark mode, re-checked against HEX", () => {
    const layout = readFileSync(join(process.cwd(), "app/layout.tsx"), "utf8");
    expect(layout).toContain("const lifted = accentOnDark(b.accent);");
    expect(layout).toContain("const darkAccent = HEX.test(lifted) ? lifted : b.accent;");
    const darkRule = layout.slice(layout.indexOf("html.dark {"), layout.indexOf("</head>"));
    expect(darkRule.match(/\$\{[^}]+\}/g)).toEqual(Array(4).fill("${darkAccent}"));
  });
});
