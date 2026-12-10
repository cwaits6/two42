import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPEARANCE_KEY,
  APPEARANCE_OPTIONS,
  APPEARANCES,
  DISPLAY_PREFS_SCRIPT,
  parseAppearance,
  resolveScheme,
} from "@/lib/appearance";

describe("parseAppearance", () => {
  it("keeps a stored Light or Dark", () => {
    expect(parseAppearance("light")).toBe("light");
    expect(parseAppearance("dark")).toBe("dark");
  });

  it.each([null, undefined, "", "system", "Dark", "sepia", 1])("reads %p as System", (raw) => {
    expect(parseAppearance(raw)).toBe("system");
  });
});

describe("resolveScheme", () => {
  it.each([
    ["system", false, "light"],
    ["system", true, "dark"],
    ["light", false, "light"],
    ["light", true, "light"],
    ["dark", false, "dark"],
    ["dark", true, "dark"],
  ] as const)("%s on a device whose dark setting is %s shows %s", (choice, deviceDark, shown) => {
    expect(resolveScheme(choice, deviceDark)).toBe(shown);
  });
});

it("offers System first, then Light and Dark", () => {
  expect(APPEARANCE_OPTIONS.map((o) => o.label)).toEqual(["System", "Light", "Dark"]);
  expect(APPEARANCE_OPTIONS.map((o) => o.value)).toEqual([...APPEARANCES]);
});

describe("the before-paint script", () => {
  type Stored = Record<string, string> | "blocked";

  function run(stored: Stored, deviceDark: boolean | "no matchMedia") {
    const classes = new Set<string>(["dark"]);
    const dataset: Record<string, string> = {};
    const document = {
      documentElement: {
        dataset,
        classList: {
          toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
        },
      },
    };
    const localStorage = {
      getItem: (key: string) => {
        if (stored === "blocked") throw new Error("storage is blocked");
        return stored[key] ?? null;
      },
    };
    const window =
      deviceDark === "no matchMedia" ? {} : { matchMedia: () => ({ matches: deviceDark }) };
    new Function("document", "localStorage", "window", DISPLAY_PREFS_SCRIPT)(document, localStorage, window);
    return { dark: classes.has("dark"), textsize: dataset.textsize };
  }

  it.each([
    [{}, false, false],
    [{}, true, true],
    [{ [APPEARANCE_KEY]: "light" }, false, false],
    [{ [APPEARANCE_KEY]: "light" }, true, false],
    [{ [APPEARANCE_KEY]: "dark" }, false, true],
    [{ [APPEARANCE_KEY]: "dark" }, true, true],
    [{ [APPEARANCE_KEY]: "sepia" }, true, true],
  ] as [Record<string, string>, boolean, boolean][])(
    "with %j stored and the device's dark setting %s, dark is %s",
    (stored, deviceDark, dark) => {
      expect(run(stored, deviceDark).dark).toBe(dark);
    },
  );

  it("agrees with parseAppearance and resolveScheme for every stored value", () => {
    for (const raw of [undefined, "system", "light", "dark", "other"]) {
      for (const deviceDark of [false, true]) {
        const stored: Record<string, string> = raw === undefined ? {} : { [APPEARANCE_KEY]: raw };
        expect(run(stored, deviceDark).dark).toBe(
          resolveScheme(parseAppearance(raw), deviceDark) === "dark",
        );
      }
    }
  });

  it("follows the device when storage is blocked", () => {
    expect(run("blocked", true).dark).toBe(true);
    expect(run("blocked", false).dark).toBe(false);
  });

  it("is light where the browser has no matchMedia", () => {
    expect(run({}, "no matchMedia").dark).toBe(false);
  });

  it("still applies the saved text size", () => {
    expect(run({ "pref-textsize": "larger" }, false).textsize).toBe("larger");
    expect(run({ "pref-textsize": "huge" }, false).textsize).toBeUndefined();
  });

  it("is the script the root layout puts in <head> with the request's nonce", () => {
    const layout = readFileSync("app/layout.tsx", "utf8");
    const head = layout.slice(layout.indexOf("<head>"), layout.indexOf("</head>"));
    expect(head).toMatch(/<script\s+nonce=\{nonce\}[^>]*__html: DISPLAY_PREFS_SCRIPT/);
  });
});
