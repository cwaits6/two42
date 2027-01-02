import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "@/theme/palette";

import { ActionSheetHost } from "./ActionSheetHost.android";
import { showActionSheet } from "./actionSheet.android";

type Dismiss = () => void;
type MockModifier = { name: string; value: unknown };
const mockHide = jest.fn(async () => {});
let mockSheet: { onDismissRequest: Dismiss; containerColor: string };
let mockHost: { colorScheme: string; colorOverrides: Record<string, string> };

jest.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const named = (name: string) => (value: unknown) => ({ name, value });
  const selectable = (selected: boolean, onPress: () => void, role: string) => ({ name: "selectable", value: { selected, onPress, role } });
  return Object.fromEntries([["selectable", selectable], ...["clickable", "defaultMinSize", "fillMaxWidth", "padding", "verticalScroll", "weight"].map((name) => [name, named(name)])]);
});
jest.mock("@expo/ui/jetpack-compose", () => {
  const { createElement, useImperativeHandle } = jest.requireActual("react");
  const { Pressable, Text, View } = jest.requireActual("react-native");
  const of = (modifiers: MockModifier[], name: string) => modifiers.find((modifier) => modifier.name === name)?.value;
  return {
    Host: ({ children, ...props }: { children: unknown } & typeof mockHost) => {
      mockHost = props;
      return children;
    },
    ModalBottomSheet: ({ children, ref, ...props }: { children: unknown; ref: unknown } & typeof mockSheet) => {
      mockSheet = props;
      useImperativeHandle(ref, () => ({ hide: mockHide }));
      return createElement(View, { testID: "sheet" }, children);
    },
    Column: ({ children, modifiers }: { children: unknown; modifiers: MockModifier[] }) =>
      createElement(View, { testID: "content", scrolls: modifiers.some(({ name }) => name === "verticalScroll") }, children),
    Row: ({ children, modifiers }: { children: unknown; modifiers: MockModifier[] }) => {
      const choice = of(modifiers, "selectable") as { selected: boolean; onPress: () => void; role: string } | undefined;
      return createElement(
        Pressable,
        {
          testID: "choice",
          onPress: choice?.onPress ?? of(modifiers, "clickable"),
          style: of(modifiers, "defaultMinSize"),
          chosen: choice && { selected: choice.selected, role: choice.role },
        },
        children,
      );
    },
    Icon: ({ tint, size, modifiers }: { tint: string; size: number; modifiers?: MockModifier[] }) =>
      createElement(View, { testID: "check", style: { color: tint, width: size }, inset: modifiers }),
    Text: ({ children, color }: { children: unknown; color: string }) => createElement(Text, { style: { color } }, children),
  };
});

const mode = jest.spyOn(ReactNative, "useColorScheme");
const open = (...request: Parameters<typeof showActionSheet>) => act(async () => showActionSheet(...request));
const words = () => screen.getAllByTestId("choice").map((row) => (row.children[0] as unknown as { children: string[] }).children[0]);

beforeEach(async () => {
  mockHide.mockReset().mockResolvedValue(undefined);
  mode.mockReturnValue("light");
  await render(<ActionSheetHost />);
});
afterEach(() => act(async () => mockSheet?.onDismissRequest()));

describe("ActionSheetHost on Android", () => {
  it("draws nothing until a sheet is asked for", () => {
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("lists every choice in one scrolling sheet, with Cancel last and rows tall enough to tap", async () => {
    await open({ title: "More", message: "Pick one", options: ["Cancel", "One", "Two", "Three", "Four"], cancelButtonIndex: 0 }, jest.fn());
    expect(screen.getByText("More")).toBeTruthy();
    expect(screen.getByText("Pick one")).toBeTruthy();
    expect(words()).toEqual(["One", "Two", "Three", "Four", "Cancel"]);
    expect(screen.getByTestId("content").props.scrolls).toBe(true);
    for (const row of screen.getAllByTestId("choice")) expect(row).toHaveStyle({ minHeight: 56 });
  });

  it("runs a choice once, after the sheet has closed", async () => {
    let closed = () => {};
    mockHide.mockReturnValue(new Promise((done) => (closed = done)));
    const chosen = jest.fn();
    await open({ options: ["One", "Two", "Cancel"], cancelButtonIndex: 2 }, chosen);
    await fireEvent.press(screen.getByText("Two"));
    await fireEvent.press(screen.getByText("One"));
    expect(chosen).not.toHaveBeenCalled();
    await act(async () => closed());
    expect(chosen.mock.calls).toEqual([[1]]);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("keeps the choice when Back dismisses the sheet as it closes", async () => {
    mockHide.mockReturnValue(new Promise(() => {}));
    const chosen = jest.fn();
    await open({ options: ["One", "Cancel"], cancelButtonIndex: 1 }, chosen);
    await fireEvent.press(screen.getByText("One"));
    await act(async () => mockSheet.onDismissRequest());
    expect(chosen.mock.calls).toEqual([[0]]);
  });

  it("answers Cancel when Back, a tap outside or a swipe dismisses it", async () => {
    const chosen = jest.fn();
    await open({ options: ["One", "Cancel"], cancelButtonIndex: 1 }, chosen);
    await act(async () => mockSheet.onDismissRequest());
    expect(chosen.mock.calls).toEqual([[1]]);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("marks the choice in force with a check, and to TalkBack", async () => {
    const chosen = jest.fn();
    await open({ options: ["8:00 AM", "9:00 AM", "10:00 AM", "Cancel"], cancelButtonIndex: 3, selectedIndex: 1 }, chosen);
    const rows = screen.getAllByTestId("choice");
    const [no, yes] = [false, true].map((selected) => ({ selected, role: "radioButton" }));
    expect(rows.map((row) => row.props.chosen)).toEqual([no, yes, no, undefined]);
    expect(rows.map((row) => row.queryAll((inner) => inner.props.testID === "check").length)).toEqual([0, 1, 0, 0]);
    // Jetpack Compose takes padding given to an icon out of its size.
    expect(screen.getByTestId("check").props.inset).toBeUndefined();
    expect(screen.getByTestId("check")).toHaveStyle({ color: palette.light.clayText, width: 24 });
    await fireEvent.press(screen.getByText("10:00 AM"));
    expect(chosen.mock.calls).toEqual([[2]]);
  });

  it("marks nothing on a list of actions", async () => {
    await open({ options: ["Edit", "Delete", "Cancel"], cancelButtonIndex: 2 }, jest.fn());
    expect(screen.getAllByTestId("choice").map((row) => row.props.chosen)).toEqual([undefined, undefined, undefined]);
    expect(screen.queryByTestId("check")).toBeNull();
  });

  it.each(["light", "dark"] as const)("draws in the app's own colors in %s", async (scheme) => {
    mode.mockReturnValue(scheme);
    await open({ options: ["Delete", "Edit", "Cancel"], cancelButtonIndex: 2, destructiveButtonIndex: 0 }, jest.fn());
    expect(mockHost).toMatchObject({ colorScheme: scheme, colorOverrides: { surface: palette[scheme].card } });
    expect(mockSheet.containerColor).toBe(palette[scheme].card);
    expect(screen.getByText("Delete")).toHaveStyle({ color: palette[scheme].danger });
    expect(screen.getByText("Edit")).toHaveStyle({ color: palette[scheme].espresso });
  });
});
