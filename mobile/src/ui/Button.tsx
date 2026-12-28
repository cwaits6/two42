import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import type { ColorToken } from "@/theme/palette";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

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
  const colors = useColors();
  const styles = useStyles();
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
        Platform.OS === "android" && styles.target,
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
          <Icon name={icon} size={22} tintColor={colors[labelColor[kind]]} />
        ) : null}
        <Text variant="bodyStrong" color={colors[labelColor[kind]]} style={styles.label} maxFontSizeMultiplier={maxFontSizeMultiplier}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const labelColor: Record<Kind, ColorToken> = {
  primary: "white",
  secondary: "clayText",
  plain: "clayText",
  danger: "danger",
};

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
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
    // A short word such as Edit is narrower than Android's touch target.
    target: { minWidth: MIN_TARGET },
    danger: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.dangerTint },
    row: { flexDirection: "row", alignItems: "center", gap: space.sm },
    label: { textAlign: "center", flexShrink: 1 },
  }),
);
