import { useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, TextInput, View, type HostInstance, type ViewInstance } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";

import { space } from "@/theme/tokens";

import type { KeyboardSpaceProps } from "./KeyboardSpace";

type Box = { x: number; y: number; width: number; height: number };

/**
 * Whether a field is on this page. The pages under it, a list beside it and a
 * page behind a modal hear the same keyboard, and must stay where they are.
 */
function holds(content: HostInstance, field: HostInstance) {
  for (let node = field.parentElement; node; node = node.parentElement) {
    if (node === content) return true;
    // A modal's tree is inside the page that opens it, but its window is not.
    if (node.tagName === "RN:ModalHostView") return false;
  }
  return false;
}

/**
 * Ends its content where the keyboard starts, and keeps it clear of the system
 * bars and a display cutout. An edge-to-edge window keeps its height on Android
 * when the keyboard opens, and a page can't be scrolled past its own end, so
 * without this a field in a page's lower half stays covered. Each side is
 * measured from the page's own place in the window, so a page that already ends
 * above the bottom bar, or starts below the top bar, gets no second gap.
 */
export function KeyboardSpace({ children, scroll, top = false }: KeyboardSpaceProps) {
  const page = useRef<ViewInstance>(null);
  const insets = useSafeAreaInsets();
  const frame = useSafeAreaFrame();
  const [box, setBox] = useState<Box | null>(null);
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);

  const measure = () => page.current?.measureInWindow((x, y, width, height) => setBox({ x, y, width, height }));

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => {
      measure();
      setKeyboardTop(endCoordinates.screenY);
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => setKeyboardTop(null));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const over = (overlap: number) => (box ? Math.max(0, overlap) : 0);
  const bottom = box ? box.y + box.height : 0;
  const right = box ? box.x + box.width : 0;
  const clear = {
    paddingTop: top ? over(frame.y + insets.top - (box?.y ?? 0)) : 0,
    paddingLeft: over(frame.x + insets.left - (box?.x ?? 0)),
    paddingRight: over(right - (frame.x + frame.width - insets.right)),
    paddingBottom: over(Math.max(bottom - (frame.y + frame.height - insets.bottom), keyboardTop === null ? 0 : bottom - keyboardTop)),
  };

  const pageTop = box?.y ?? 0;
  useEffect(() => {
    const view = scroll?.current;
    const field = TextInput.State.currentlyFocusedInput();
    const content = view?.getInnerViewRef();
    if (keyboardTop === null || !view || !field || !content || !holds(content, field)) return;
    field.measureInWindow((_x, y, _width, height) => {
      const hidden = Math.min(y + height + space.lg - keyboardTop, y - pageTop - space.lg);
      if (hidden <= 0) return;
      content.measureInWindow((_left, contentTop) => view.scrollTo({ y: pageTop - contentTop + hidden, animated: true }));
    });
  }, [keyboardTop, pageTop, scroll]);

  return (
    <View ref={page} collapsable={false} onLayout={measure} style={[styles.page, clear]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
