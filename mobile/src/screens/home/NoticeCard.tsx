import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, View } from "react-native";

import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

import type { HomeNotice, HomeOpen } from "./groupHome";

/** A date of a repeating event that was deleted or moved, with where it went. */
export function NoticeCard({ notice, onOpen }: { notice: HomeNotice; onOpen: (open: HomeOpen) => void }) {
  const stacked = useStacked();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={notice.detail ? `${notice.title}. ${notice.detail}` : notice.title}
      accessibilityHint="Opens the event"
      onPress={() => onOpen(notice.open)}
      style={({ pressed }) => [styles.card, adaptiveRowStyle(stacked), pressed && styles.pressed]}
      testID={`home-notice-${notice.kind}`}
    >
      <SymbolView
        name={notice.kind === "skipped" ? "calendar.badge.minus" : "mappin.and.ellipse"}
        size={24}
        tintColor={colors.marigoldText}
      />
      <View style={styles.text}>
        <Text variant="heading">{notice.title}</Text>
        {notice.detail ? <Text variant="callout">{notice.detail}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: MIN_TARGET,
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.marigold,
  },
  pressed: { opacity: 0.7 },
  text: { ...adaptiveText, gap: 2 },
});
