import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";

import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";

import { Text } from "./Text";

type Kind = "primary" | "secondary" | "plain" | "danger";

export function Button({
  label,
  kind = "primary",
  busy = false,
  disabled,
  style,
  maxFontSizeMultiplier,
  ...props
}: Omit<PressableProps, "children" | "style"> & {
  label: string;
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
        {busy ? <ActivityIndicator color={kind === "primary" ? colors.white : colors.clayText} /> : null}
        <Text variant="bodyStrong" color={labelColor[kind]} style={styles.label} maxFontSizeMultiplier={maxFontSizeMultiplier}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

// The navigation bar keeps one height at every text size, as the system's own
// header buttons do.
const HEADER_MAX_SCALE = 1.2;

/** A text button for a screen's navigation bar. */
export function HeaderButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button kind="plain" label={label} onPress={onPress} maxFontSizeMultiplier={HEADER_MAX_SCALE} />;
}

const labelColor: Record<Kind, string> = {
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
  label: { textAlign: "center" },
});
