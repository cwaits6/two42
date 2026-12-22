import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon, type IconName } from "./Icon";

import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";

import { AdaptiveRow, adaptiveText } from "./AdaptiveRow";
import { Text } from "./Text";

/** What VoiceOver reads for a row: its label, then its count and detail. */
export function rowAccessibilityLabel(label: string, count?: string | null, detail?: string | null): string {
  return [label, count, detail].filter(Boolean).join(", ");
}

/**
 * One line of a grouped list: a label, an optional detail under it, an optional count in a pill on
 * the right, and a chevron when it opens something.
 */
export function Row({
  label,
  detail,
  count,
  icon,
  leading,
  trailing,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  selected,
  disabled,
  destructive,
  testID,
  action,
}: {
  label: string;
  detail?: string | null;
  /** A short count such as "2 new", kept on the right so the row stays one line tall. */
  count?: string | null;
  icon?: IconName;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** What VoiceOver reads for a pressable row instead of its label, count and detail. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  selected?: boolean;
  /** Keeps the row a button that can't be pressed, so it still says whether it is selected. */
  disabled?: boolean;
  destructive?: boolean;
  testID?: string;
  /** What a control inside a pressable row does: VoiceOver can't focus it, so the row offers it as an action. */
  action?: { label: string; onPress: () => void };
}) {
  const body = (
    <>
      <AdaptiveRow style={styles.main}>
        {leading}
        {icon ? <Icon name={icon} size={22} tintColor={destructive ? colors.danger : colors.clayText} /> : null}
        <View style={styles.text}>
          <Text variant="body" color={destructive ? colors.danger : colors.espresso}>
            {label}
          </Text>
          {detail ? (
            <Text variant="caption" color={colors.muted}>
              {detail}
            </Text>
          ) : null}
        </View>
      </AdaptiveRow>
      {count ? (
        <View style={styles.count} testID={testID ? `${testID}-count` : undefined}>
          <Text variant="caption" color={colors.clayText} style={styles.countText}>
            {count}
          </Text>
        </View>
      ) : null}
      {trailing}
      {onPress && !trailing ? <Icon name="chevronRight" size={14} tintColor={colors.muted} /> : null}
    </>
  );
  const spoken = rowAccessibilityLabel(label, count, detail);
  // A control in `trailing` has to stay reachable, so only a plain row reads as one element.
  const whole = !!count && !trailing;
  if (!onPress)
    return (
      <View style={styles.row} testID={testID} accessible={whole} accessibilityLabel={whole ? spoken : undefined}>
        {body}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? spoken}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      accessibilityActions={action ? [{ name: "action", label: action.label }] : undefined}
      onAccessibilityAction={action ? () => action.onPress() : undefined}
      style={({ pressed }) => [styles.row, (pressed || selected) && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

/** Rows on one card, with hairlines between them. */
export function RowGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.groupWrap}>
      {title ? (
        <Text variant="eyebrow" color={colors.marigoldText} style={styles.groupTitle}>
          {title.toUpperCase()}
        </Text>
      ) : null}
      <View style={styles.group}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TARGET + 8,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  pressed: { backgroundColor: colors.panel },
  main: { ...adaptiveText, gap: space.md },
  text: { ...adaptiveText, gap: 2 },
  // Capped so a long count wraps inside the pill instead of squeezing the label on a narrow phone.
  count: {
    flexShrink: 1,
    maxWidth: "40%",
    minWidth: 24,
    alignItems: "center",
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.clayTint,
  },
  countText: { textAlign: "center" },
  groupWrap: { gap: space.sm },
  groupTitle: { paddingHorizontal: space.xs },
  group: {
    backgroundColor: colors.card,
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
  },
});
