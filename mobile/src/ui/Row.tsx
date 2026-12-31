import type { ReactNode } from "react";
import { Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { Icon, type IconName } from "./Icon";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { AdaptiveRow, adaptiveText, useStacked } from "./AdaptiveRow";
import { Text, TEXT_MAX_SCALE } from "./Text";

const ICON_SIZE = 22;
/** Just over the widest word in a label that has a count, "Requests", at the default text size. */
const LABEL_MIN = 75;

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
  below,
  trailing,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  selected,
  expanded,
  disabled,
  destructive,
  testID,
  action,
}: {
  label: string;
  detail?: string | null;
  /** A short count such as "2 new", kept on the right, on one line. */
  count?: string | null;
  icon?: IconName;
  leading?: ReactNode;
  /** Shown under the label and detail. A pressable row reads as one element, so its words belong in `accessibilityLabel` too. */
  below?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** What VoiceOver reads for a pressable row instead of its label, count and detail. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  selected?: boolean;
  /** For a row that opens something under its list: whether it is open. The chevron points down or up. */
  expanded?: boolean;
  /** Keeps the row a button that can't be pressed, so it still says whether it is selected. */
  disabled?: boolean;
  destructive?: boolean;
  testID?: string;
  /** What a control inside a pressable row does: VoiceOver can't focus it, so the row offers it as an action. */
  action?: { label: string; onPress: () => void };
}) {
  const colors = useColors();
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  const stacked = useStacked();
  const labelBasis = LABEL_MIN * Math.min(fontScale, TEXT_MAX_SCALE) + (icon && !stacked ? ICON_SIZE + space.md : 0);
  const main = (
    <AdaptiveRow style={count ? [styles.main, { flexBasis: labelBasis }] : styles.main}>
      {leading}
      {icon ? <Icon name={icon} size={ICON_SIZE} tintColor={destructive ? colors.danger : colors.clayText} /> : null}
      <View style={styles.text}>
        <Text variant="body" color={destructive ? colors.danger : colors.espresso}>
          {label}
        </Text>
        {detail ? (
          <Text variant="caption" color={colors.muted}>
            {detail}
          </Text>
        ) : null}
        {below}
      </View>
    </AdaptiveRow>
  );
  const body = (
    <>
      {count ? (
        <View style={styles.line}>
          {main}
          <View style={styles.count} testID={testID ? `${testID}-count` : undefined}>
            <Text variant="caption" color={colors.clayText} style={styles.countText}>
              {count}
            </Text>
          </View>
        </View>
      ) : (
        main
      )}
      {trailing}
      {onPress && !trailing ? <Icon name={expanded === undefined ? "chevronRight" : expanded ? "chevronUp" : "chevronDown"} size={14} tintColor={colors.muted} /> : null}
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
      accessibilityState={{ selected: !!selected, disabled: !!disabled, ...(expanded === undefined ? null : { expanded }) }}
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
  const colors = useColors();
  const styles = useStyles();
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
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
    // Both bases must be definite: Yoga starts a growing container without one at the full row width,
    // which squeezes the pill. The pill moves to its own line once the label's longest word needs the space.
    line: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "flex-end",
      columnGap: space.md,
      rowGap: space.xs,
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
    },
    count: {
      flexShrink: 1,
      maxWidth: "100%",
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
  }),
);
