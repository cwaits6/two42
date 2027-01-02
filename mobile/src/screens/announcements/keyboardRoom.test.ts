import { act, renderHook } from "@testing-library/react-native";
import { Keyboard, type HostInstance, type ScrollViewInstance } from "react-native";

import { space } from "@/theme/tokens";

import { scrollToClear, useKeyboardRoom, type Room } from "./keyboardRoom";

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// A 120-point bar under a text box that starts at 500, with the keyboard from 560.
const room: Room = { pageTop: 50, foot: 560, blockTop: 500, barTop: 548, barBottom: 668, atEnd: true };

it("stays still when the bar is clear of the keyboard", () => {
  expect(scrollToClear({ ...room, foot: 700 })).toBe(0);
});

it("brings the bar's foot above the keyboard", () => {
  const by = scrollToClear(room);
  expect(room.barBottom - by).toBeLessThan(room.foot);
});

it("keeps the line being typed in view when the bar is taller than the room", () => {
  const by = scrollToClear({ ...room, barBottom: 1300 });
  expect(room.blockTop - by).toBeGreaterThan(room.pageTop);
});

it("follows the last line of a long block, and the first when the cursor is elsewhere in it", () => {
  const long = { ...room, blockTop: 150, barTop: 900, barBottom: 1020 };
  expect(long.barBottom - scrollToClear(long)).toBeLessThan(long.foot);
  expect(long.blockTop - scrollToClear({ ...long, atEnd: false })).toBeGreaterThan(long.pageTop);
});

it("scrolls the page when the controls move while the keyboard is open, and not when it is closed", async () => {
  jest.useFakeTimers();
  const at = (y: number, height: number) =>
    ({ measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => done(0, y, 390, height) }) as HostInstance;
  const scrollTo = jest.fn();
  // Scrolled 30 points down already; the page runs from 50 to the screen's foot at 850.
  const page = {
    current: { scrollTo, getNativeScrollRef: () => at(50, 800), getInnerViewRef: () => at(20, 1200) } as unknown as ScrollViewInstance,
  };
  const keyboard = jest.spyOn(Keyboard, "metrics").mockReturnValue(undefined);
  const { result } = await renderHook(() =>
    useKeyboardRoom(page, () => ({ block: at(500, 48), bar: at(548, 120), atEnd: true })),
  );
  const move = () =>
    act(async () => {
      result.current();
      await jest.runAllTimersAsync();
    });

  await move();
  expect(scrollTo).not.toHaveBeenCalled();

  keyboard.mockReturnValue({ screenX: 0, screenY: 560, width: 390, height: 290 });
  await move();
  // The controls end at 668, which the keyboard's top at 560 covers.
  expect(scrollTo).toHaveBeenCalledWith({ y: 30 + 668 + space.sm - 560, animated: true });
});
