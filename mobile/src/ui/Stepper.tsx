import { Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { AdaptiveRow } from "./AdaptiveRow";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * A small number set with − and +, never typed. The number itself is adjustable, so VoiceOver can
 * swipe it up or down. At the top, + still hears the press, which `onLimit` answers.
 */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max,
  onLimit,
  disabled = false,
  testID,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  /** The highest value + reaches; left out, there is none. */
  max?: number;
  /** Told of a press on + at `max`, to say why it stays. */
  onLimit?: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const atMin = value <= min;
  const atMax = max !== undefined && value >= max;
  const down = () => {
    if (!disabled && !atMin) onChange(value - 1);
  };
  const up = () => {
    if (disabled) return;
    if (atMax) onLimit?.();
    else onChange(value + 1);
  };
  const button = (name: "minus" | "add", action: string, end: boolean, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action} ${label}`}
      accessibilityState={{ disabled: disabled || end }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, (pressed || disabled || end) && styles.dim]}
      testID={testID ? `${testID}-${action.toLowerCase()}` : undefined}
    >
      <Icon name={name} size={20} tintColor={colors.clayText} />
    </Pressable>
  );
  return (
    <AdaptiveRow style={styles.row}>
      <Text variant="body" style={styles.label} accessibilityElementsHidden importantForAccessibility="no">
        {label}
      </Text>
      <View style={styles.controls}>
        {button("minus", "Decrease", atMin, down)}
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityValue={{ text: String(value) }}
          accessibilityState={{ disabled }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => (e.nativeEvent.actionName === "increment" ? up() : down())}
          style={styles.value}
          testID={testID}
        >
          <Text variant="heading">{String(value)}</Text>
        </View>
        {button("add", "Increase", atMax, up)}
      </View>
    </AdaptiveRow>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.sm, minHeight: 48, justifyContent: "space-between" },
    label: { flexShrink: 1 },
    controls: { flexDirection: "row", alignItems: "center", gap: space.sm },
    button: {
      width: 48,
      height: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
    },
    value: { minWidth: 40, minHeight: 48, alignItems: "center", justifyContent: "center" },
    dim: { opacity: 0.6 },
  }),
);
