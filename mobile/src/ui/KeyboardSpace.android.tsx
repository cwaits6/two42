import { useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, StyleSheet, View, type ViewInstance } from "react-native";

/**
 * Ends its content where the keyboard starts. An edge-to-edge window keeps its
 * height on Android when the keyboard opens, and a page can't be scrolled past
 * its own end, so without this a field in a page's lower half stays covered.
 */
export function KeyboardSpace({ children }: { children: ReactNode }) {
  const page = useRef<ViewInstance>(null);
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => {
      page.current?.measureInWindow((_x, y, _width, height) => setCovered(Math.max(0, y + height - endCoordinates.screenY)));
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => setCovered(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return (
    <View ref={page} collapsable={false} style={[styles.page, { paddingBottom: covered }]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1 } });
