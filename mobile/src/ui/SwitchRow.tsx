import { Platform, StyleSheet, Switch, View } from "react-native";

import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Text } from "./Text";

export function SwitchRow({
  label,
  detail,
  value,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <Text variant="bodyStrong">{label}</Text>
        {detail ? (
          <Text variant="caption" color={colors.muted}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        style={Platform.OS === "android" && [styles.target, disabled && styles.locked]}
        trackColor={{ true: colors.clay }}
        // Android's own thumb is teal when on; iPhone's is already white.
        thumbColor={Platform.OS === "android" ? colors.white : undefined}
        accessibilityLabel={label}
        accessibilityHint={detail}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: MIN_TARGET },
  text: { flex: 1, gap: 2 },
  // Android draws the switch smaller than a touch target; the space around it takes the touch too.
  target: { minWidth: MIN_TARGET, minHeight: MIN_TARGET },
  // The colors set above replace the grey Android gives a disabled switch; iPhone's fades by itself.
  locked: { opacity: 0.5 },
});
