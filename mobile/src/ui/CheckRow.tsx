import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { AdaptiveRow, adaptiveText } from "./AdaptiveRow";
import { Icon } from "./Icon";
import { rowAccessibilityLabel } from "./Row";
import { Text } from "./Text";

/** One line of a grouped list that is ticked or not, or "mixed" when it holds for only some. */
export function CheckRow({
  label,
  detail,
  leading,
  below,
  trailing,
  checked,
  disabled = false,
  onToggle,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  label: string;
  detail?: string | null;
  leading?: ReactNode;
  /** Shown under the label and detail. The row reads as one element, so its words belong in `accessibilityLabel` too. */
  below?: ReactNode;
  /** A word on the right, such as "Some". */
  trailing?: string | null;
  checked: boolean | "mixed";
  disabled?: boolean;
  onToggle: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const on = checked === true;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel ?? rowAccessibilityLabel(label, trailing, detail)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onToggle}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={testID}
    >
      <AdaptiveRow style={styles.main}>
        <Icon name={on ? "checkboxChecked" : "checkbox"} size={24} tintColor={on ? colors.clayText : colors.muted} />
        {leading}
        <View style={styles.text}>
          <Text variant="bodyStrong">{label}</Text>
          {detail ? (
            <Text variant="caption" color={colors.muted}>
              {detail}
            </Text>
          ) : null}
          {below}
        </View>
        {trailing ? (
          <Text variant="body" color={colors.muted}>
            {trailing}
          </Text>
        ) : null}
      </AdaptiveRow>
    </Pressable>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      minHeight: MIN_TARGET + 8,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.hairline,
      justifyContent: "center",
    },
    main: { gap: space.md },
    text: { ...adaptiveText, gap: 2 },
    pressed: { backgroundColor: colors.panel },
  }),
);
