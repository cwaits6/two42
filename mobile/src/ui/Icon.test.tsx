import { render, renderHook } from "@testing-library/react-native";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Icon, ICONS, tabIcon, toolbarIcons, useToolbarIcon } from "./Icon";

const mockSymbolView = jest.fn((_props: unknown) => null);
const mockMaterialImage = jest.fn(async (symbol: string, size: number, _color: string) => ({ uri: `material:${symbol}:${size}` }));
jest.mock("expo-symbols", () => ({
  SymbolView: (props: unknown) => mockSymbolView(props),
  unstable_getMaterialSymbolSourceAsync: (symbol: string, size: number, color: string) => mockMaterialImage(symbol, size, color),
}));

const mockLogWarn = jest.fn();
jest.mock("@/log", () => ({ logWarn: (...args: unknown[]) => mockLogWarn(...args) }));

// The package's `exports` hides the table, so it is read by path.
const MATERIAL_SYMBOLS = new Set(
  Object.keys(
    JSON.parse(readFileSync(join(dirname(require.resolve("expo-symbols/package.json")), "build/android/symbols.json"), "utf8")) as Record<string, number>,
  ),
);

type Row = { ios?: string; android?: string };

/** The icon names the app can't draw on one of its platforms. */
function incomplete(table: Record<string, Row>): string[] {
  return Object.entries(table).flatMap(([name, row]) => [
    ...(row.ios ? [] : [`${name}: no iPhone symbol`]),
    ...(row.android && MATERIAL_SYMBOLS.has(row.android) ? [] : [`${name}: no Android symbol`]),
  ]);
}

describe("the icon table", () => {
  it("gives every name an iPhone symbol and an Android symbol that exists", () => {
    expect(incomplete(ICONS)).toEqual([]);
  });

  it("fails a name missing either symbol, or naming an Android symbol that doesn't exist", () => {
    expect(
      incomplete({
        add: ICONS.add,
        noAndroid: { ios: "plus" },
        noIphone: { android: "add" },
        emptyIphone: { ios: "", android: "add" },
        unknownAndroid: { ios: "plus", android: "not_a_symbol" },
      }),
    ).toEqual(["noAndroid: no Android symbol", "noIphone: no iPhone symbol", "emptyIphone: no iPhone symbol", "unknownAndroid: no Android symbol"]);
  });

  it("names each icon for what it shows, not for a platform's symbol", () => {
    expect(Object.keys(ICONS).filter((name) => !/^[a-z][A-Za-z]*$/.test(name))).toEqual([]);
  });
});

describe("Icon", () => {
  it("draws the name's symbols at the size and tint it is given", async () => {
    await render(<Icon name="add" size={22} tintColor="red" />);
    expect(mockSymbolView).toHaveBeenLastCalledWith({ name: { ios: "plus", android: "add" }, size: 22, tintColor: "red" });
  });

  it("draws Prayer's hands in the tint and leaves the sparkle layer clear", async () => {
    await render(<Icon name="prayer" size={22} tintColor="red" />);
    expect(mockSymbolView).toHaveBeenLastCalledWith({
      name: { ios: "hands.sparkles", android: "folded_hands" },
      size: 22,
      type: "palette",
      colors: ["red", "transparent"],
    });
  });
});

describe("toolbar icons", () => {
  it("is the SF Symbol on iPhone", async () => {
    const { result } = await renderHook(() => useToolbarIcon());
    expect(result.current("add")).toBe("plus");
    expect(result.current("more")).toBe("ellipsis");
  });

  // The build writes the platform into the code, so a test can't switch it; each platform's icons are asked for by name.
  it("is a drawn Material Symbol on Android, once the images are loaded", async () => {
    const android = toolbarIcons("android");
    expect(android.needsLoad).toBe(true);
    expect(android.icon("add")).toBeUndefined();
    await android.load();
    expect(android.icon("add")).toEqual({ uri: "material:add:24" });
    expect(android.icon("more")).toEqual({ uri: "material:more_horiz:24" });
    expect(mockMaterialImage).toHaveBeenCalledTimes(Object.keys(ICONS).length);
  });

  it("draws an Android icon again when the first try fails", async () => {
    mockMaterialImage.mockRejectedValueOnce(new Error("no font"));
    const android = toolbarIcons("android");
    await android.load();
    expect(android.icon("add")).toEqual({ uri: "material:add:24" });
  });

  it("leaves out an Android icon that can't be drawn, after three tries", async () => {
    mockMaterialImage.mockClear();
    mockMaterialImage.mockImplementation(async (symbol, size) => {
      if (symbol === "add") throw new Error("no font");
      return { uri: `material:${symbol}:${size}` };
    });
    const android = toolbarIcons("android");
    await android.load();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `material:${symbol}:${size}` }));
    expect(android.icon("add")).toBeUndefined();
    expect(android.icon("bell")).toEqual({ uri: "material:notifications:24" });
    expect(mockMaterialImage.mock.calls.filter(([symbol]) => symbol === "add")).toHaveLength(3);
    expect(mockLogWarn).toHaveBeenCalledWith("Toolbar icons could not be drawn", expect.any(Error), { step: "draw_toolbar_icons", ids: { missing: 1 } });
  });

  it("draws the icons still missing when it is loaded again", async () => {
    mockMaterialImage.mockClear();
    mockMaterialImage.mockImplementation(async (symbol, size) => {
      if (symbol === "add") throw new Error("no font");
      return { uri: `material:${symbol}:${size}` };
    });
    const android = toolbarIcons("android");
    expect(await android.load()).toBe(false);
    mockMaterialImage.mockClear();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `material:${symbol}:${size}` }));
    expect(await android.load()).toBe(true);
    expect(android.icon("add")).toEqual({ uri: "material:add:24" });
    expect(mockMaterialImage.mock.calls.map(([symbol]) => symbol)).toEqual(["add"]);
    await android.load();
    expect(mockMaterialImage).toHaveBeenCalledTimes(1);
  });

  it("tells the screens that already rendered when a later load draws a missing icon", async () => {
    mockMaterialImage.mockImplementation(async (symbol, size) => {
      if (symbol === "add") throw new Error("no font");
      return { uri: `material:${symbol}:${size}` };
    });
    const android = toolbarIcons("android");
    await android.load();
    const rendered = android.lookup();
    const listener = jest.fn();
    android.subscribe(listener);
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `material:${symbol}:${size}` }));
    await android.load();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(android.lookup()).not.toBe(rendered);
    expect(rendered("add")).toBeUndefined();
    expect(android.lookup()("add")).toEqual({ uri: "material:add:24" });
  });

  it("tells no screen when a load draws nothing new", async () => {
    mockMaterialImage.mockImplementation(async (symbol, size) => {
      if (symbol === "add") throw new Error("no font");
      return { uri: `material:${symbol}:${size}` };
    });
    const android = toolbarIcons("android");
    await android.load();
    const listener = jest.fn();
    android.subscribe(listener);
    await android.load();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `material:${symbol}:${size}` }));
    expect(listener).not.toHaveBeenCalled();
  });

  it("draws nothing ahead of time on iPhone", async () => {
    mockMaterialImage.mockClear();
    const iphone = toolbarIcons("ios");
    expect(iphone.needsLoad).toBe(false);
    await iphone.load();
    expect(mockMaterialImage).not.toHaveBeenCalled();
    expect(iphone.icon("delete")).toBe("trash");
  });
});

describe("tabIcon", () => {
  it("names both platforms' symbols", () => {
    expect(tabIcon("calendar")).toEqual({ sf: "calendar", md: "calendar_today" });
  });

  it("names the chosen tab's symbols when it has its own icon", () => {
    expect(tabIcon("home", "homeFilled")).toEqual({
      sf: { default: "house", selected: "house.fill" },
      md: { default: "home", selected: "home" },
    });
  });
});
