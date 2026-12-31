import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Keyboard, StyleSheet, Text, TextInput, View, type HostInstance, type ScrollViewInstance } from "react-native";

import { KeyboardSpace } from "./KeyboardSpace.android";
import type { KeyboardSpaceProps } from "./KeyboardSpace";

type Listener = (event: { endCoordinates: { screenY: number } }) => void;
type Box = [x: number, y: number, width: number, height: number];

const WINDOW = { x: 0, y: 0, width: 400, height: 800 };
const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
let mockInsets = NO_INSETS;
let mockFrame = WINDOW;
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => mockInsets,
  useSafeAreaFrame: () => mockFrame,
}));

let listeners: { name: string; listener: Listener }[] = [];
const PAGE: Box = [0, 80, 400, 700];
const measured = (box: Box) =>
  jest
    .spyOn(View.prototype as unknown as HostInstance, "measureInWindow")
    .mockImplementation((callback) => callback(...box));

beforeEach(() => {
  listeners = [];
  mockInsets = NO_INSETS;
  mockFrame = WINDOW;
  jest.spyOn(Keyboard, "addListener").mockImplementation(((name: string, listener: Listener) => {
    const added = { name, listener };
    listeners.push(added);
    return { remove: () => (listeners = listeners.filter((other) => other !== added)) };
  }) as unknown as typeof Keyboard.addListener);
  measured(PAGE);
});

afterEach(() => jest.restoreAllMocks());

const page = async (props: Omit<KeyboardSpaceProps, "children"> = {}) => {
  const shown = await render(
    <KeyboardSpace {...props}>
      <Text testID="inside">Notes</Text>
    </KeyboardSpace>,
  );
  await fireEvent(screen.getByTestId("inside").parent!, "layout");
  return shown;
};
const spaces = () => StyleSheet.flatten(screen.getByTestId("inside").parent!.props.style);
const space = () => spaces().paddingBottom;
const keyboard = (name: string, screenY = 0) =>
  act(async () => listeners.filter((added) => added.name === name).forEach(({ listener }) => listener({ endCoordinates: { screenY } })));

type Node = { tagName?: string; parentElement: Node | null };
/** A page's scroll view, scrolled 100 down: its content starts 100 above the page. */
const scroller = () => {
  const content = {
    parentElement: null,
    measureInWindow: (callback: (...box: Box) => void) => callback(0, PAGE[1] - 100, 400, 1500),
  };
  const scrollTo = jest.fn();
  return { content, scrollTo, ref: { current: { scrollTo, getInnerViewRef: () => content } as unknown as ScrollViewInstance } };
};
const typingIn = (parentElement: Node, y: number, height = 52) =>
  jest.spyOn(TextInput.State, "currentlyFocusedInput").mockReturnValue({
    parentElement,
    measureInWindow: (callback: (...box: Box) => void) => callback(16, y, 368, height),
  } as unknown as HostInstance);

describe("the space a page leaves for the Android keyboard", () => {
  it("ends the page where the keyboard starts, and gives the room back when it closes", async () => {
    await page();
    expect(space()).toBe(0);
    await keyboard("keyboardDidShow", 500);
    expect(space()).toBe(80 + 700 - 500);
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
    expect(listeners).toEqual([]);
  });

  it("scrolls the field being typed in up from behind the keyboard, and leaves one in view alone", async () => {
    const { content, scrollTo, ref } = scroller();
    const field = (y: number, height?: number) => typingIn({ parentElement: content }, y, height);

    field(600);
    await page({ scroll: ref });
    await keyboard("keyboardDidShow", 500);
    // 52 tall, 16 of room under it: 168 too low.
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 268, animated: true });

    scrollTo.mockClear();
    await keyboard("keyboardDidHide");
    field(200);
    await keyboard("keyboardDidShow", 500);
    expect(scrollTo).not.toHaveBeenCalled();

    // A field taller than the room above the keyboard shows its start.
    await keyboard("keyboardDidHide");
    field(300, 900);
    await keyboard("keyboardDidShow", 500);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 100 + 300 - 80 - 16, animated: true });
  });

  it("leaves the page under the one being typed in where it was", async () => {
    const under = scroller();
    const open = scroller();
    await render(
      <>
        <KeyboardSpace scroll={under.ref}>
          <Text>Household</Text>
        </KeyboardSpace>
        <KeyboardSpace scroll={open.ref}>
          <Text>Add person</Text>
        </KeyboardSpace>
      </>,
    );
    typingIn({ parentElement: open.content }, 600);
    await keyboard("keyboardDidShow", 500);
    expect(open.scrollTo).toHaveBeenCalledTimes(1);
    expect(under.scrollTo).not.toHaveBeenCalled();
  });

  it("leaves the page behind a modal where it was, though the modal is drawn from inside it", async () => {
    const { content, scrollTo, ref } = scroller();
    await page({ scroll: ref });
    typingIn({ parentElement: { tagName: "RN:ModalHostView", parentElement: content } }, 600);
    await keyboard("keyboardDidShow", 500);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe("the space a page leaves for the system bars", () => {
  it.each([
    ["the gesture bar", 24],
    ["the three-button bar", 48],
  ])("ends above %s", async (_bar, bottom) => {
    mockInsets = { ...NO_INSETS, top: 30, bottom };
    measured([0, 80, 400, 720]);
    await page();
    expect(spaces()).toMatchObject({ paddingTop: 0, paddingBottom: bottom, paddingLeft: 0, paddingRight: 0 });
    await keyboard("keyboardDidShow", 500);
    expect(space()).toBe(300);
  });

  it("adds nothing under a page that already ends above the bottom bar's tabs", async () => {
    mockInsets = { ...NO_INSETS, bottom: 24 };
    measured([0, 80, 400, 640]);
    await page();
    expect(space()).toBe(0);
  });

  it("keeps clear of a cutout beside the page, only on the side that reaches it", async () => {
    mockFrame = { x: 0, y: 0, width: 800, height: 400 };
    mockInsets = { ...NO_INSETS, left: 40, right: 48 };
    measured([0, 56, 800, 344]);
    await page();
    expect(spaces()).toMatchObject({ paddingLeft: 40, paddingRight: 48 });
    measured([300, 56, 500, 344]);
    await page();
    expect(screen.getAllByTestId("inside").length).toBeGreaterThan(0);
    expect(spaces()).toMatchObject({ paddingLeft: 0, paddingRight: 48 });
  });

  it("keeps a page with no top bar clear of the status bar", async () => {
    mockInsets = { ...NO_INSETS, top: 30 };
    measured([0, 0, 400, 800]);
    await page({ top: true });
    expect(spaces().paddingTop).toBe(30);
  });
});
