import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { colors, MIN_TARGET, radius, space, type Color } from "@/theme/tokens";

import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

type Kind = "primary" | "secondary" | "plain" | "danger";

export function Button({
  label,
  icon,
  kind = "primary",
  busy = false,
  disabled,
  style,
  maxFontSizeMultiplier,
  ...props
}: Omit<PressableProps, "children" | "style"> & {
  label: string;
  /** Drawn before the label, which still says everything the icon does. */
  icon?: IconName;
  kind?: Kind;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
  maxFontSizeMultiplier?: number;
}) {
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy }}
      disabled={inactive}
      style={({ pressed }) => [
        styles.base,
        styles[kind],
        pressed && kind === "primary" && { backgroundColor: colors.clayPressed },
        pressed && kind !== "primary" && { opacity: 0.7 },
        inactive && { opacity: 0.5 },
        style,
      ]}
      {...props}
    >
      <View style={styles.row}>
        {busy ? (
          <ActivityIndicator color={kind === "primary" ? colors.white : colors.clayText} />
        ) : icon ? (
          <Icon name={icon} size={22} tintColor={labelColor[kind]} />
        ) : null}
        <Text variant="bodyStrong" color={labelColor[kind]} style={styles.label} maxFontSizeMultiplier={maxFontSizeMultiplier}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const labelColor: Record<Kind, Color> = {
  primary: colors.white,
  secondary: colors.clayText,
  plain: colors.clayText,
  danger: colors.danger,
};

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TARGET + 8,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: colors.clay },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.hairline },
  plain: { backgroundColor: "transparent", minHeight: MIN_TARGET, paddingHorizontal: space.sm },
  danger: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.dangerTint },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  label: { textAlign: "center", flexShrink: 1 },
});
