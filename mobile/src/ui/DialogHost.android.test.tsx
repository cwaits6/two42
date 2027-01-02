import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as ReactNative from "react-native";

import { palette } from "@/theme/palette";

import { dialogRequests, showDialog } from "./dialog.android";
import { DialogHost } from "./DialogHost.android";

type MockModifier = { name: string; value: unknown };
type MockDialog = {
  onDismissRequest: () => void;
  properties: { dismissOnBackPress: boolean; dismissOnClickOutside: boolean };
  colors: { containerColor: string };
};
let mockDialog: MockDialog;
let mockHost: { colorScheme: string; colorOverrides: Record<string, string> };

jest.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const named = (name: string) => (value: unknown) => ({ name, value });
  return Object.fromEntries(["defaultMinSize", "fillMaxWidth", "testID", "verticalScroll"].map((name) => [name, named(name)]));
});
jest.mock("@expo/ui/jetpack-compose", () => {
  const { createElement } = jest.requireActual("react");
  const { Pressable, Text, View } = jest.requireActual("react-native");
  const of = (modifiers: MockModifier[], name: string) => modifiers.find((modifier) => modifier.name === name);
  const slot = (testID: string) => (props: { children: unknown }) => createElement(View, { testID, ...props });
  const AlertDialog = ({ children, ...props }: { children: unknown } & MockDialog) => {
    mockDialog = props;
    return createElement(View, { testID: "dialog" }, children);
  };
  return {
    Host: ({ children, ...props }: { children: unknown } & typeof mockHost) => {
      mockHost = props;
      return children;
    },
    AlertDialog: Object.assign(AlertDialog, { Title: slot("title-slot"), Text: slot("text-slot"), ConfirmButton: slot("button-slot") }),
    Column: ({ children, modifiers }: { children: unknown; modifiers: MockModifier[] }) =>
      createElement(View, { testID: "words", scrolls: !!of(modifiers, "verticalScroll") }, children),
    FlowRow: slot("buttons"),
    TextButton: ({ children, modifiers, onClick }: { children: unknown; modifiers: MockModifier[]; onClick: () => void }) =>
      createElement(Pressable, { testID: of(modifiers, "testID")?.value, style: of(modifiers, "defaultMinSize")?.value, onPress: onClick }, children),
    Text: ({ children, color, style }: { children: unknown; color: string; style: object }) => createElement(Text, { style: { ...style, color } }, children),
  };
});

const mode = jest.spyOn(ReactNative, "useColorScheme");
const open = (...asked: Parameters<typeof showDialog>) => act(async () => showDialog(...asked));
const inside = (testID: string, words: string) => screen.getByTestId(testID).queryAll((inner) => inner.children[0] === words).length > 0;

beforeEach(async () => {
  mode.mockReturnValue("light");
  await render(<DialogHost />);
});
afterEach(() => act(async () => dialogRequests.get().forEach((request) => request.answer())));

describe("DialogHost on Android", () => {
  it("draws nothing until a dialog is asked for", () => {
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("scrolls the title and the message together, with the buttons outside them", async () => {
    await open("Not saved", "Try again.");
    expect(screen.getByTestId("words").props.scrolls).toBe(true);
    expect([inside("words", "Not saved"), inside("words", "Try again."), inside("words", "OK")]).toEqual([true, true, false]);
    expect([inside("text-slot", "Not saved"), inside("button-slot", "OK")]).toEqual([true, true]);
  });

  it("makes each button tall and wide enough to tap, and names it for the flows", async () => {
    await open("Delete this?", undefined, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive" }]);
    for (const id of ["dialog-button-0", "dialog-button-1"]) expect(screen.getByTestId(id)).toHaveStyle({ minWidth: 48, minHeight: 48 });
    expect(screen.queryByTestId("dialog-button-2")).toBeNull();
  });

  it("runs the button that was tapped and closes", async () => {
    const [kept, deleted] = [jest.fn(), jest.fn()];
    await open("Delete this?", undefined, [{ text: "Cancel", onPress: kept }, { text: "Delete", onPress: deleted }]);
    await fireEvent.press(screen.getByText("Delete"));
    expect([kept.mock.calls.length, deleted.mock.calls.length]).toEqual([0, 1]);
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("closes on Back or a tap outside, and changes nothing", async () => {
    const ran = jest.fn();
    await open("Delete this?", undefined, [{ text: "Cancel", onPress: ran }, { text: "Delete", onPress: ran }]);
    expect(mockDialog.properties).toEqual({ dismissOnBackPress: true, dismissOnClickOutside: true });
    await act(async () => mockDialog.onDismissRequest());
    expect(ran).not.toHaveBeenCalled();
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("stays open on both when its button must be chosen", async () => {
    await open("Saved", undefined, [{ text: "OK" }], { cancelable: false });
    expect(mockDialog.properties).toEqual({ dismissOnBackPress: false, dismissOnClickOutside: false });
    await act(async () => mockDialog.onDismissRequest());
    await fireEvent.press(screen.getByText("OK"));
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("shows the next message once the first is closed", async () => {
    await open("First");
    await open("Second");
    expect(screen.queryByText("Second")).toBeNull();
    await fireEvent.press(screen.getByText("OK"));
    expect(screen.getByText("Second")).toBeTruthy();
  });

  it.each(["light", "dark"] as const)("draws in the app's own colors in %s, with a red button for a delete", async (scheme) => {
    mode.mockReturnValue(scheme);
    await open("Delete this?", "It goes for everyone.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive" }]);
    const { card, espresso, subtle, clayText, danger } = palette[scheme];
    expect(mockHost).toMatchObject({ colorScheme: scheme, colorOverrides: { surface: card, error: danger } });
    expect(mockDialog.colors.containerColor).toBe(card);
    expect(screen.getByText("Delete this?")).toHaveStyle({ color: espresso });
    expect(screen.getByText("It goes for everyone.")).toHaveStyle({ color: subtle });
    expect(screen.getByText("Cancel")).toHaveStyle({ color: clayText });
    expect(screen.getByText("Delete")).toHaveStyle({ color: danger });
  });
});
