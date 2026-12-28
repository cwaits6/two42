import { act, render, screen } from "@testing-library/react-native";
import { Keyboard, StyleSheet, Text, View, type HostInstance } from "react-native";
import { KeyboardSpace } from "./KeyboardSpace.android";

type Listener = (event: { endCoordinates: { screenY: number } }) => void;

const listeners = new Map<string, Listener>();
const PAGE = { top: 80, height: 700 };

beforeEach(() => {
  listeners.clear();
  jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, listener: Listener) => {
    listeners.set(name, listener);
    return { remove: () => listeners.delete(name) };
  }) as unknown as typeof Keyboard.addListener);
  jest
    .spyOn(View.prototype as unknown as HostInstance, "measureInWindow")
    .mockImplementation((callback) => callback(0, PAGE.top, 400, PAGE.height));
});

afterEach(() => jest.restoreAllMocks());

const page = () =>
  render(
    <KeyboardSpace>
      <Text testID="inside">Notes</Text>
    </KeyboardSpace>,
  );
const space = () => StyleSheet.flatten(screen.getByTestId("inside").parent!.props.style).paddingBottom;
const keyboard = (name: string, screenY = 0) => act(async () => listeners.get(name)!({ endCoordinates: { screenY } }));

describe("the space a page leaves for the Android keyboard", () => {
  it("ends the page where the keyboard starts, and gives the room back when it closes", async () => {
    await page();
    expect(space()).toBe(0);
    await keyboard("keyboardDidShow", 500);
    expect(space()).toBe(PAGE.top + PAGE.height - 500);
    await keyboard("keyboardDidHide");
    expect(space()).toBe(0);
  });

  it("leaves no room when the keyboard opens below the page", async () => {
    await page();
    await keyboard("keyboardDidShow", 800);
    expect(space()).toBe(0);
  });

  it("stops listening when the page goes", async () => {
    const shown = await page();
    await shown.unmount();
    expect(listeners.size).toBe(0);
  });
});
