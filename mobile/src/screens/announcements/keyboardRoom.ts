import { useEffect, useRef, type RefObject } from "react";
import { Keyboard, Platform, type HostInstance, type ScrollViewInstance } from "react-native";

import { MIN_TARGET, space } from "@/theme/tokens";

/** The iPhone's form header, which its page scrolls under. */
const HEADER = Platform.OS === "ios" ? 64 : 0;
/** The system's own scroll to the text box goes first. */
const SETTLE_MS = 120;

export type Room = {
  pageTop: number;
  /** Where the keyboard starts. */
  foot: number;
  blockTop: number;
  barTop: number;
  barBottom: number;
  /** The cursor is on the line above the bar. */
  atEnd: boolean;
};

/** How far to scroll so the bar clears the keyboard, with the line being typed still in view. */
export function scrollToClear({ pageTop, foot, blockTop, barTop, barBottom, atEnd }: Room): number {
  const keep = atEnd ? Math.max(blockTop, barTop - MIN_TARGET) : blockTop;
  return Math.max(0, Math.min(barBottom + space.sm - foot, keep - pageTop - HEADER));
}

const box = (view: HostInstance) =>
  new Promise<{ top: number; bottom: number }>((resolve) =>
    view.measureInWindow((_x, y, _width, height) => resolve({ top: y, bottom: y + height })),
  );

/** What is on the screen now: the text box being edited, and the controls under it. */
export type Editing = { block: HostInstance; bar: HostInstance; atEnd: boolean };

async function clear(view: ScrollViewInstance, { block, bar, atEnd }: Editing) {
  const frame = view.getNativeScrollRef();
  const content = view.getInnerViewRef();
  const keyboard = Keyboard.metrics();
  if (!frame || !content || !keyboard?.height) return;
  const [pageBox, contentBox, blockBox, barBox] = await Promise.all([frame, content, block, bar].map(box));
  const by = scrollToClear({
    pageTop: pageBox.top,
    // Android's page already ends at the keyboard. A sheet on the iPhone measures from its own top, and ends at the screen's foot.
    foot: Platform.OS === "android" ? pageBox.bottom : pageBox.bottom - keyboard.height,
    blockTop: blockBox.top,
    barTop: barBox.top,
    barBottom: barBox.bottom,
    atEnd,
  });
  if (by > 0) view.scrollTo({ y: pageBox.top - contentBox.top + by, animated: true });
}

/**
 * Keeps the controls under the text box above the keyboard: a page moves only
 * the box itself clear of it. Call the function returned when the controls move.
 */
export function useKeyboardRoom(page: RefObject<ScrollViewInstance | null> | undefined, editing: () => Editing | null): () => void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function soon() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const now = editing();
      if (page?.current && now) void clear(page.current, now);
    }, SETTLE_MS);
  }

  const latest = useRef(soon);
  useEffect(() => {
    latest.current = soon;
  });
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => latest.current());
    return () => {
      shown.remove();
      clearTimeout(timer.current);
    };
  }, []);

  return soon;
}
