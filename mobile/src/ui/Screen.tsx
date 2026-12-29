import type { ReactNode, Ref } from "react";
import { Platform, RefreshControl, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";

import { colors, READABLE_WIDTH, space } from "@/theme/tokens";

import { KeyboardSpace } from "./KeyboardSpace";
import { MATERIAL_ITEM } from "./material";

/**
 * A scrolling page on Warm Paper, held to a readable width on wide windows.
 * The native header above it handles the safe area at the top.
 */
export function Screen({
  children,
  refreshing,
  onRefresh,
  wide = false,
  scrollRef,
  scrollToOverflowEnabled,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Use the whole width, for list-and-detail layouts that split it themselves. */
  wide?: boolean;
  scrollRef?: Ref<ScrollViewInstance>;
  /** Lets `scrollTo` reach the iPhone's real top, a negative offset under its floating header. */
  scrollToOverflowEnabled?: boolean;
}) {
  return (
    <KeyboardSpace>
      <ScrollView
        ref={scrollRef}
        scrollToOverflowEnabled={scrollToOverflowEnabled}
        style={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        // Without the keyboard's inset, a field or control below it can't be scrolled into view.
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, Platform.OS === "android" && styles.belowAddButton]}
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.clay} />
          ) : undefined
        }
      >
        <View style={[styles.inner, !wide && styles.readable]}>{children}</View>
      </ScrollView>
    </KeyboardSpace>
  );
}

export const pageStyles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
});

const styles = StyleSheet.create({
  page: pageStyles.page,
  content: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xxl * 2 },
  // Android's floating Add button covers the page's bottom right; the last row scrolls clear of it.
  belowAddButton: { paddingBottom: MATERIAL_ITEM + space.lg + space.xl },
  inner: { gap: space.lg, width: "100%", alignSelf: "center" },
  readable: { maxWidth: READABLE_WIDTH },
});
