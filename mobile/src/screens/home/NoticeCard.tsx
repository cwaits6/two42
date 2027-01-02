import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

import type { HomeNotice, HomeOpen } from "./groupHome";

/** A cancelled event or date, or one deleted or moved, with where it went. */
export function NoticeCard<Open = HomeOpen>({
  notice,
  onOpen,
}: {
  notice: Pick<HomeNotice, "kind" | "title" | "detail"> & { open: Open };
  onOpen: (open: Open) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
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
      <Icon
        name={notice.kind === "moved" ? "location" : "calendarSkipped"}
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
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
  }),
);
