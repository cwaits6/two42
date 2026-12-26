import { act, renderHook } from "@testing-library/react-native";
import type { AppStateStatus } from "react-native";

const mockMaterialImage = jest.fn(async (symbol: string, size: number) => ({ uri: `material:${symbol}:${size}` }));
jest.mock("expo-symbols", () => ({
  SymbolView: () => null,
  unstable_getMaterialSymbolSourceAsync: (symbol: string, size: number) => mockMaterialImage(symbol, size),
}));
// Jest resolves the iPhone's files, so the Android build's image table is named here.
jest.mock("./toolbarImages", () => jest.requireActual("./toolbarImages.android"));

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

beforeEach(() => {
  jest.useFakeTimers();
  mockMaterialImage.mockReset();
  mockLogWarn.mockReset();
  appState = undefined;
  // The module reads the platform once, when it is first loaded, so each test loads its own copy on the test's React.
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
});

afterEach(() => {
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

  it("shows the drawn icons once a later try draws them, and stops trying", async () => {
    mockMaterialImage.mockRejectedValue(new Error("no font"));
    const toolbarIcon = await renderHook(() => icons.useToolbarIcon());
    await renderHook(() => icons.useToolbarIconsLoaded());
    await wait(0);
    mockMaterialImage.mockReset();
    mockMaterialImage.mockImplementation(async (symbol, size) => ({ uri: `material:${symbol}:${size}` }));
    await wait(10_000);
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
    expect(toolbarIcon.result.current("more")).toEqual({ uri: "material:more_horiz:24" });
    await wait(3_600_000);
    await toFront();
    expect(mockMaterialImage).toHaveBeenCalledTimes(names.length);
  });
});
