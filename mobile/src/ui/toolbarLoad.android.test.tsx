import { act, renderHook } from "@testing-library/react-native";
import type { AppStateStatus } from "react-native";

const mockMaterialImage = jest.fn(async (symbol: string, size: number) => ({ uri: `file:///cache/${symbol}-${size}.png` }));
jest.mock("expo-symbols", () => ({
  SymbolView: () => null,
  unstable_getMaterialSymbolSourceAsync: (symbol: string, size: number) => mockMaterialImage(symbol, size),
}));
// Jest resolves the iPhone's files, so the Android build's image table is named here.
jest.mock("./toolbarImages", () => jest.requireActual("./toolbarImages.android"));

// The files Android has removed from the app's cache folder.
const mockGone = new Set<string>();
jest.mock("expo-file-system", () => ({
  File: function File(uri: string) {
    return { uri, exists: !mockGone.has(uri) };
  },
}));

const mockLogWarn = jest.fn();
jest.mock("@/log", () => ({ logWarn: (...args: unknown[]) => mockLogWarn(...args) }));

type IconModule = typeof import("./Icon");

let appState: ((state: AppStateStatus) => void) | undefined;
let icons: IconModule;
let names: IconModule["TOOLBAR_ICON_NAMES"];

/** The number of loads so far: each one that draws nothing tries every icon three times. */
const loads = () => mockMaterialImage.mock.calls.length / (names.length * 3);
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const toFront = () =>
  act(async () => {
    appState?.("active");
    await jest.advanceTimersByTimeAsync(0);
  });

/** The module reads the platform and the build's switches once, when it is first loaded, so each test loads its own copy on the test's React. */
function loadIcons() {
  const react = jest.requireActual("react");
  jest.isolateModules(() => {
    jest.doMock("react", () => react);
    const native = jest.requireActual<typeof import("react-native")>("react-native");
    native.Platform.OS = "android";
    jest.spyOn(native.AppState, "addEventListener").mockImplementation((_type, listener) => {
      appState = listener as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof native.AppState.addEventListener>;
    });
    icons = jest.requireActual("./Icon");
  });
  names = icons.TOOLBAR_ICON_NAMES;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockMaterialImage.mockReset();
  mockLogWarn.mockReset();
  mockGone.clear();
  appState = undefined;
  delete process.env.EXPO_PUBLIC_NO_TOOLBAR_DRAW;
  loadIcons();
});

afterEach(() => {
  delete process.env.EXPO_PUBLIC_NO_TOOLBAR_DRAW;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("loading the toolbar icons on Android", () => {
  it("opens the first screen with every toolbar icon showing when no icon can be drawn", async () => {
    mockMaterialImage.mockRejectedValue(new Error("no font"));
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    expect(names.filter((name) => toolbarIcon.result.current(name) == null)).toEqual([]);
    const seen: boolean[] = [];
    await renderHook(() => seen.push(icons.useToolbarIconsLoaded()));
    await wait(0);
    expect([seen[0], seen.at(-1)]).toEqual([false, true]);
    expect(loads()).toBe(1);
    expect(names.filter((name) => toolbarIcon.result.current(name) == null)).toEqual([]);
    expect(mockLogWarn).toHaveBeenCalledWith("Toolbar icons could not be drawn", expect.any(Error), {
      step: "draw_toolbar_icons",
      ids: { missing: names.length },
    });
  });

  it("tries again after 10 seconds, 1 minute and 5 minutes, then only when the app comes back to the front", async () => {
    mockMaterialImage.mockRejectedValue(new Error("no font"));
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    expect(loads()).toBe(1);
    await wait(9_999);
    expect(loads()).toBe(1);
    await wait(1);
    expect(loads()).toBe(2);
    await wait(59_999);
    expect(loads()).toBe(2);
    await wait(1);
    expect(loads()).toBe(3);
    await wait(299_999);
    expect(loads()).toBe(3);
    await wait(1);
    expect(loads()).toBe(4);
    await wait(3_600_000);
    expect(loads()).toBe(4);
    await toFront();
    expect(loads()).toBe(5);
    await toFront();
    expect(loads()).toBe(6);
  });

  it.each(["background", "inactive"] as const)("neither tries again nor checks the drawn files when the app goes to %s", async (state) => {
    const leave = () =>
      act(async () => {
        appState?.(state);
        await jest.advanceTimersByTimeAsync(0);
      });
    mockMaterialImage.mockImplementation(async (symbol, size) => {
      if (symbol === "edit") throw new Error("no font");
      return { uri: `file:///cache/${symbol}-${size}.png` };
    });
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    const draws = mockMaterialImage.mock.calls.length;
    mockGone.add("file:///cache/info-24.png");
    await leave();
    expect(mockMaterialImage).toHaveBeenCalledTimes(draws);
    expect(toolbarIcon.result.current("info")).toEqual({ uri: "file:///cache/info-24.png" });
    await toFront();
    expect(mockMaterialImage.mock.calls.length).toBeGreaterThan(draws);
  });

  it("shows the drawn icons once a later try draws them, and stops trying", async () => {
    mockMaterialImage.mockRejectedValue(new Error("no font"));
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    mockMaterialImage.mockReset();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `file:///cache/${symbol}-${size}.png` }));
    await wait(10_000);
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
    expect(toolbarIcon.result.current("more")).toEqual({ uri: "file:///cache/more_horiz-24.png" });
    await wait(3_600_000);
    await toFront();
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
  });

  it("shows the shipped image of a drawn icon whose file is gone when the app comes back to the front, and draws it again", async () => {
    const drawnImage = async (symbol: string, size: number) => ({ uri: `file:///cache/${symbol}-${size}.png` });
    mockMaterialImage.mockImplementation(drawnImage);
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    expect(toolbarIcon.result.current("edit")).toEqual({ uri: "file:///cache/edit-24.png" });
    const shipped = jest.requireActual<typeof import("./toolbarImages.android")>("./toolbarImages.android").TOOLBAR_IMAGES;

    mockGone.add("file:///cache/edit-24.png");
    mockGone.add("file:///cache/info-24.png");
    mockMaterialImage.mockReset();
    mockMaterialImage.mockRejectedValue(new Error("no font"));
    await toFront();
    expect(toolbarIcon.result.current("edit")).toBe(shipped.edit);
    expect(toolbarIcon.result.current("info")).toBe(shipped.info);
    expect(toolbarIcon.result.current("more")).toEqual({ uri: "file:///cache/more_horiz-24.png" });
    expect(mockLogWarn).toHaveBeenCalledWith("Toolbar icons could not be drawn", expect.any(Error), { step: "draw_toolbar_icons", ids: { missing: 2 } });

    mockGone.clear();
    mockMaterialImage.mockReset();
    mockMaterialImage.mockImplementation(drawnImage);
    await toFront();
    expect(mockMaterialImage.mock.calls.map(([symbol]) => symbol).sort()).toEqual(["edit", "info"]);
    expect(toolbarIcon.result.current("edit")).toEqual({ uri: "file:///cache/edit-24.png" });
  });

  it("draws nothing again when the app comes back to the front with every drawn file in place", async () => {
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `file:///cache/${symbol}-${size}.png` }));
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    await toFront();
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
  });
});

describe("the build switch that turns toolbar icon drawing off", () => {
  it("fails every draw without trying when EXPO_PUBLIC_NO_TOOLBAR_DRAW is 1", async () => {
    process.env.EXPO_PUBLIC_NO_TOOLBAR_DRAW = "1";
    loadIcons();
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    expect(mockMaterialImage).not.toHaveBeenCalled();
    expect(names.filter((name) => toolbarIcon.result.current(name) == null)).toEqual([]);
    expect(mockLogWarn).toHaveBeenCalledWith("Toolbar icons could not be drawn", expect.any(Error), {
      step: "draw_toolbar_icons",
      ids: { missing: names.length },
    });
  });

  it.each([undefined, "0", "true"])("draws the icons when the variable is %s", async (value) => {
    if (value !== undefined) process.env.EXPO_PUBLIC_NO_TOOLBAR_DRAW = value;
    loadIcons();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `file:///cache/${symbol}-${size}.png` }));
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
    expect(mockLogWarn).not.toHaveBeenCalled();
  });
});
