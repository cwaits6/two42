import { useIsFocused, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { space, WIDE_BREAKPOINT } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Text } from "./Text";

/** Laid out from the window's width, never the device model, so Split View and folding both work. */
export function useWide(): boolean {
  return useWindowDimensions().width >= WIDE_BREAKPOINT;
}

/**
 * Which item a list shows beside it on a wide window. On a narrow one, opening
 * an item pushes its own screen; and when a wide window narrows (a foldable
 * folding, Split View shrinking) the open item moves to its own screen
 * rather than disappearing. Tabs stay mounted, so only the tab in view moves
 * its item; the others show theirs again only if the window widens.
 */
export function useSelection<T extends string>(hrefFor: (id: T) => Href) {
  const wide = useWide();
  const router = useRouter();
  const focused = useIsFocused();
  const [selected, setSelected] = useState<T | null>(null);
  const moved = useRef<T | null>(null);

  useEffect(() => {
    if (wide || !selected || !focused || moved.current === selected) return;
    moved.current = selected;
    router.push(hrefFor(selected));
    // Only a change of width moves the open item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wide]);
  const clear = useCallback(() => setSelected(null), []);
  /** Clears only if `id` is still open, for work that finishes after another item was opened. */
  const clearIf = useCallback((id: T) => setSelected((held) => (held === id ? null : held)), []);

  return {
    wide,
    selected: wide ? selected : null,
    open: (id: T) => {
      moved.current = null;
      if (wide) setSelected(id);
      else router.push(hrefFor(id));
    },
    clear,
    clearIf,
  };
}

/** The list, and on a wide window the open item beside it. */
export function ListDetail({
  wide,
  list,
  detail,
  placeholder,
}: {
  wide: boolean;
  list: ReactNode;
  detail: ReactNode | null;
  placeholder: string;
}) {
  const colors = useColors();
  if (!wide) return <>{list}</>;
  return (
    <View style={styles.split}>
      <View style={styles.list}>{list}</View>
      <View style={styles.detail}>
        {detail ?? (
          <View style={styles.placeholder}>
            <Text variant="body" color={colors.muted}>
              {placeholder}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function DetailPane({ children }: { children: ReactNode }) {
  return <View style={styles.pane}>{children}</View>;
}

const styles = StyleSheet.create({
  split: { flexDirection: "row", gap: space.xl, alignItems: "flex-start" },
  list: { flexBasis: 360, flexGrow: 0, flexShrink: 1, minWidth: 300, gap: space.md },
  detail: { flex: 1, gap: space.lg },
  placeholder: { padding: space.xl, alignItems: "center" },
  pane: { gap: space.lg },
});
