import { StyleSheet, Switch, View } from "react-native";

import { colors, MIN_TARGET, space } from "@/theme/tokens";

import { Text } from "./Text";

export function SwitchRow({
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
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
        trackColor={{ true: colors.clay }}
        accessibilityLabel={label}
        accessibilityHint={detail}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: MIN_TARGET },
  text: { flex: 1, gap: 2 },
});
