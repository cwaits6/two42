import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState, type RefObject } from "react";
import { Keyboard, Platform, StyleSheet, View, type HostInstance } from "react-native";

import type { LocationSuggestion } from "@/data/eventLocations";
import { backend } from "@/services";

import { LocationField } from "./LocationField";

jest.mock("@/services", () => ({ backend: { suggestLocations: jest.fn(), locationAddress: jest.fn() } }));
let mockIds = 0;
jest.mock("expo-crypto", () => ({ randomUUID: () => `session-${(mockIds += 1)}` }));

const suggest = jest.mocked(backend.suggestLocations);
const address = jest.mocked(backend.locationAddress);

const OAK: LocationSuggestion = { id: "p1", text: "200 Oak Street, Springfield, IL, USA", main: "200 Oak Street", secondary: "Springfield, IL, USA" };
const HALL: LocationSuggestion = { id: "p2", text: "Oak Hall", main: "Oak Hall", secondary: null };
const FULL = "200 Oak St, Springfield, IL 62701, USA";

function Form({ editable, page }: { editable?: boolean; page?: RefObject<HostInstance | null> }) {
  const [value, setValue] = useState("");
  return <LocationField value={value} onChangeText={setValue} editable={editable} page={page} />;
}

const field = () => screen.getByTestId("event-location");
const list = () => screen.queryByTestId("location-suggestions");
const type = (text: string) => fireEvent.changeText(field(), text);
/** Past the pause after the last keystroke, and through the answer. */
const wait = () => act(async () => void (await jest.advanceTimersByTimeAsync(250)));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const platform = Platform.OS;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockIds = 0;
  suggest.mockResolvedValue([OAK, HALL]);
  address.mockResolvedValue(FULL);
});

afterEach(() => {
  jest.useRealTimers();
  Platform.OS = platform;
});

describe("the Location field's suggestions", () => {
  it("start at 3 characters, not counting spaces at the ends", async () => {
    await render(<Form />);
    await type("20");
    await wait();
    await type("  20  ");
    await wait();
    expect(suggest).not.toHaveBeenCalled();
    expect(list()).toBeNull();
    await type("200");
    await wait();
    expect(suggest).toHaveBeenCalledWith("200", "session-1");
    expect(screen.getAllByTestId("location-suggestion")).toHaveLength(2);
  });

  it("wait for a pause in the typing, and ask once", async () => {
    await render(<Form />);
    await type("200");
    await type("200 ");
    await type("200 O");
    expect(suggest).not.toHaveBeenCalled();
    await wait();
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenCalledWith("200 O", "session-1");
  });

  it("show two lines of text and no icon, each row a button at least 48 points high that wraps", async () => {
    await render(<Form />);
    await type("200 Oak");
    await wait();
    expect(list()!.props.accessibilityLabel).toBe("Suggested addresses");
    const rows = screen.getAllByRole("button");
    expect(rows).toHaveLength(2);
    expect(StyleSheet.flatten(rows[0].props.style)).toMatchObject({ minHeight: 48 });
    const main = screen.getByText("200 Oak Street");
    const secondary = screen.getByText("Springfield, IL, USA");
    expect(StyleSheet.flatten(main.props.style)).toMatchObject({ fontSize: 17 });
    expect(StyleSheet.flatten(secondary.props.style)).toMatchObject({ fontSize: 14 });
    for (const line of [main, secondary, screen.getByText("Oak Hall")]) expect(line.props.numberOfLines).toBeUndefined();
    expect(screen.toJSON()).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toContain("SymbolView");
  });

  it("end with the Google Maps credit, right-aligned", async () => {
    await render(<Form />);
    await type("200 Oak");
    await wait();
    const credit = screen.getByText("Google Maps");
    expect(StyleSheet.flatten(credit.props.style)).toMatchObject({ textAlign: "right", fontSize: 14 });
    const children = list()!.children;
    expect(children[children.length - 1]).toBe(screen.getByTestId("location-credit"));
  });

  it("show no list and no row when there are none", async () => {
    suggest.mockResolvedValue([]);
    await render(<Form />);
    await type("Room 242");
    await wait();
    expect(suggest).toHaveBeenCalled();
    expect(list()).toBeNull();
    expect(screen.queryByText("Google Maps")).toBeNull();
    expect(field().props.value).toBe("Room 242");
  });

  it("close below 3 characters and when the host leaves the field", async () => {
    await render(<Form />);
    await type("200 Oak");
    await wait();
    await type("20");
    expect(list()).toBeNull();
    await type("200 Oak");
    await wait();
    expect(list()).toBeTruthy();
    await fireEvent(field(), "blur");
    expect(list()).toBeNull();
    expect(field().props.value).toBe("200 Oak");
  });

  it("tell the form where the field is when the list opens, and not again while it stays open", async () => {
    const onOpen = jest.fn();
    await render(<LocationField value="" onChangeText={jest.fn()} onOpen={onOpen} />);
    await fireEvent(field().parent!.parent!, "layout", { nativeEvent: { layout: { y: 180 } } });
    await type("200 Oak");
    expect(onOpen).not.toHaveBeenCalled();
    await wait();
    expect(onOpen).toHaveBeenCalledWith(180);
    await type("200 Oak S");
    await wait();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  describe("above the keyboard", () => {
    /** A sheet 60 points down a screen 880 high: it measures from its own top, the keyboard from the screen's. */
    const PAGE = { top: 0, height: 820 };
    const page = { current: { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, PAGE.top, 400, PAGE.height) } } as RefObject<HostInstance | null>;
    /** The list's top edge on the sheet, once the form has scrolled the field into place. */
    const listAt = (y: number) =>
      jest
        .spyOn(View.prototype as unknown as HostInstance, "measureInWindow")
        .mockImplementation((callback) => callback(0, y, 300, 0));
    const keyboardAt = (screenY: number, height = 300) => jest.spyOn(Keyboard, "metrics").mockReturnValue({ screenX: 0, screenY, width: 400, height });
    const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(400)));
    const height = () => StyleSheet.flatten(list()!.props.style).maxHeight;

    let keyboardShown: () => void = () => {};
    beforeEach(() => {
      jest.spyOn(Keyboard, "addListener").mockImplementation((name, listener) => {
        if (name === "keyboardDidShow") keyboardShown = listener as () => void;
        return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
      });
    });
    afterEach(() => jest.restoreAllMocks());

    async function opened(on: typeof page | null = page) {
      await render(<Form page={on ?? undefined} />);
      await type("200 Oak");
      await wait();
    }

    it("are held to the room between the field and the keyboard, with the credit outside the rows that scroll", async () => {
      listAt(370);
      keyboardAt(600, 280);
      await opened();
      expect(height()).toBeUndefined();
      await settle();
      expect(height()).toBe(162);
      const [rows, credit] = list()!.children as { props: { testID?: string } }[];
      expect(list()!.children).toHaveLength(2);
      expect(credit.props.testID).toBe("location-credit");
      expect(screen.getAllByTestId("location-suggestion")).toHaveLength(2);
      expect(rows.props.testID).toBeUndefined();
    });

    it("are not held with no keyboard on the screen, or with no room for a row", async () => {
      listAt(370);
      keyboardAt(900, 0);
      await opened();
      await settle();
      expect(height()).toBeUndefined();
      keyboardAt(460, 420);
      await act(async () => keyboardShown());
      expect(height()).toBeUndefined();
    });

    it("are not held on a page that gives no measure of itself", async () => {
      listAt(370);
      keyboardAt(600, 280);
      await opened(null);
      await settle();
      expect(height()).toBeUndefined();
    });

    it("are measured again when the keyboard comes up", async () => {
      listAt(370);
      keyboardAt(900, 0);
      await opened();
      await settle();
      keyboardAt(600, 280);
      await act(async () => keyboardShown());
      expect(height()).toBe(162);
    });
  });

  it("keep the field in place when the list opens, so the keyboard stays", async () => {
    await render(<Form />);
    const before = field();
    await type("200 Oak");
    await wait();
    expect(field()).toBe(before);
  });
});

describe("choosing a suggestion", () => {
  async function shown() {
    await render(<Form />);
    await type("200 Oak");
    await wait();
  }

  it("fills the field with the full address and closes the list, in one session", async () => {
    await shown();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    expect(list()).toBeNull();
    expect(field().props.value).toBe(FULL);
    expect(address).toHaveBeenCalledWith("p1", "session-1");
  });

  it("starts a new session for the typing that follows", async () => {
    await shown();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    await type("400 Main");
    await wait();
    expect(suggest).toHaveBeenLastCalledWith("400 Main", "session-2");
  });

  it("keeps the suggestion's text, with no error, when the full address can't be read", async () => {
    address.mockResolvedValue(null);
    await shown();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    expect(field().props.value).toBe(OAK.text);
    address.mockRejectedValue(new Error("offline"));
    await type("200 Oak");
    await wait();
    await fireEvent.press(screen.getByText("Oak Hall"));
    expect(field().props.value).toBe("Oak Hall");
    expect(list()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps what the host typed since, when the full address arrives late", async () => {
    const late = deferred<string | null>();
    address.mockReturnValue(late.promise);
    await shown();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    expect(field().props.value).toBe(OAK.text);
    await type("Room 242");
    await act(async () => late.resolve(FULL));
    expect(field().props.value).toBe("Room 242");
  });

  it("can be changed afterwards", async () => {
    await shown();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    await type(`${FULL}, back door`);
    expect(field().props.value).toBe(`${FULL}, back door`);
  });
});

describe("a late or failed answer", () => {
  it("never reopens the list after the host left the field", async () => {
    const late = deferred<LocationSuggestion[]>();
    suggest.mockReturnValue(late.promise);
    await render(<Form />);
    await type("200 Oak");
    await wait();
    await fireEvent(field(), "blur");
    await act(async () => late.resolve([OAK]));
    expect(list()).toBeNull();
    expect(field().props.value).toBe("200 Oak");
  });

  it("is discarded when the host has typed since", async () => {
    const late = deferred<LocationSuggestion[]>();
    suggest.mockReturnValueOnce(late.promise).mockResolvedValueOnce([HALL]);
    await render(<Form />);
    await type("200 Oak");
    await wait();
    await type("Oak Hall");
    await wait();
    await act(async () => late.resolve([OAK]));
    expect(screen.queryByText("200 Oak Street")).toBeNull();
    expect(screen.getByText("Oak Hall")).toBeTruthy();
    expect(field().props.value).toBe("Oak Hall");
  });

  it("writes no address to a form that is gone", async () => {
    const late = deferred<string | null>();
    address.mockReturnValue(late.promise);
    const onChangeText = jest.fn();
    const view = await render(<LocationField value="200 Oak" onChangeText={onChangeText} />);
    await type("200 Oak");
    await wait();
    await fireEvent.press(screen.getByText("200 Oak Street"));
    expect(onChangeText).toHaveBeenLastCalledWith(OAK.text);
    await view.unmount();
    await act(async () => late.resolve(FULL));
    expect(onChangeText).not.toHaveBeenCalledWith(FULL);
  });

  it("leaves a plain text field when the service is down or never answers", async () => {
    suggest.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(new Promise(() => {}));
    await render(<Form />);
    await type("Room 242");
    await wait();
    expect(list()).toBeNull();
    await type("Room 242b");
    await wait();
    expect(list()).toBeNull();
    expect(field().props.value).toBe("Room 242b");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("where there are no suggestions", () => {
  it("is a plain text field on Android", async () => {
    Platform.OS = "android";
    await render(<Form />);
    await type("200 Oak Street");
    await wait();
    expect(suggest).not.toHaveBeenCalled();
    expect(list()).toBeNull();
    expect(field().props.value).toBe("200 Oak Street");
  });

  it("shows no list while the form saves", async () => {
    const view = await render(<Form />);
    await type("200 Oak");
    await wait();
    expect(list()).toBeTruthy();
    await view.rerender(<Form editable={false} />);
    expect(list()).toBeNull();
  });
});
