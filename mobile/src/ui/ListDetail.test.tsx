import { act, renderHook } from "@testing-library/react-native";
import { useIsFocused, useRouter, type Href } from "expo-router";
import { useWindowDimensions } from "react-native";

import { useSelection } from "./ListDetail";

jest.mock("expo-router", () => ({ useRouter: jest.fn(), useIsFocused: jest.fn() }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: jest.fn(),
}));

const push = jest.fn();
jest.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
const focused = jest.mocked(useIsFocused);
const dimensions = jest.mocked(useWindowDimensions);

function setWidth(width: number) {
  dimensions.mockReturnValue({ width, height: 900, scale: 3, fontScale: 1 });
}

async function openThenNarrow(isFocused: boolean) {
  setWidth(700);
  focused.mockReturnValue(isFocused);
  const hook = await renderHook(() => useSelection<string>((id) => `/item/${id}` as Href));
  await act(() => hook.result.current.open("a"));
  setWidth(390);
  await hook.rerender({});
  return hook;
}

beforeEach(() => push.mockClear());

describe("a wide list narrowing", () => {
  it("moves the open item to its own screen in the tab in view", async () => {
    await openThenNarrow(true);
    expect(push).toHaveBeenCalledWith("/item/a");
  });

  it("leaves the open item in a tab out of view where it was, without opening it", async () => {
    const hook = await openThenNarrow(false);
    expect(push).not.toHaveBeenCalled();
    expect(hook.result.current.selected).toBeNull();
    focused.mockReturnValue(true);
    await hook.rerender({});
    expect(push).not.toHaveBeenCalled();
    setWidth(700);
    await hook.rerender({});
    expect(hook.result.current.selected).toBe("a");
  });

  it("moves the item when that tab is in view at a later narrowing", async () => {
    const hook = await openThenNarrow(false);
    setWidth(700);
    await hook.rerender({});
    focused.mockReturnValue(true);
    await hook.rerender({});
    setWidth(390);
    await hook.rerender({});
    expect(push).toHaveBeenCalledWith("/item/a");
  });
});

describe("closing an item after a write", () => {
  it("closes it while it is still open, and leaves a newer choice open", async () => {
    setWidth(700);
    focused.mockReturnValue(true);
    const hook = await renderHook(() => useSelection<string>((id) => `/item/${id}` as Href));
    await act(() => hook.result.current.open("a"));
    await act(() => hook.result.current.open("b"));
    await act(() => hook.result.current.clearIf("a"));
    expect(hook.result.current.selected).toBe("b");
    await act(() => hook.result.current.clearIf("b"));
    expect(hook.result.current.selected).toBeNull();
  });
});
