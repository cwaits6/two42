import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { radius, space } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";
import { ANDROID_TARGET, materialRoles } from "@/ui/material";
import { Text } from "@/ui/Text";

/**
 * This mode's plain colors and their Material roles. Android's `colors` hold
 * only light values, so every Android Messages screen draws from these.
 */
export function useMaterial() {
  const { scheme, values } = useScheme();
  return { scheme, values, roles: materialRoles(values) };
}

type Kind = "filled" | "tonal" | "text" | "danger";

/** A Material button: filled, tonal, or words alone. 48dp tall at least, with a ripple. */
export function MaterialButton({
  label,
  kind = "filled",
  disabled = false,
  onPress,
  style,
  maxFontSizeMultiplier,
  testID,
}: {
  label: string;
  kind?: Kind;
  disabled?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  maxFontSizeMultiplier?: number;
  testID?: string;
}) {
  const { values, roles } = useMaterial();
  const fill = { filled: roles.primaryContainer, tonal: roles.secondaryContainer, text: undefined, danger: undefined }[kind];
  const ink = { filled: roles.onPrimaryContainer, tonal: roles.onSecondaryContainer, text: values.clayText, danger: values.danger }[kind];
  return (
    <View style={[styles.clip, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        android_ripple={{ color: roles.scrim }}
        style={[styles.button, kind === "text" || kind === "danger" ? styles.words : null, { backgroundColor: fill }, disabled && styles.off]}
        testID={testID}
      >
        <Text variant="bodyStrong" color={ink} maxFontSizeMultiplier={maxFontSizeMultiplier} style={styles.center}>
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

/** A card with one message and, at most, one thing to do about it. */
export function Notice({
  message,
  tone = "plain",
  detail,
  action,
  testID,
}: {
  message: string;
  tone?: "plain" | "failed";
  detail?: string;
  action?: { label: string; onPress: () => void };
  testID?: string;
}) {
  const { values, roles } = useMaterial();
  const failed = tone === "failed";
  return (
    <View
      style={[styles.notice, { backgroundColor: roles.surfaceContainer, borderColor: failed ? values.dangerTint : roles.outlineVariant }]}
      testID={testID}
    >
      <Text
        variant={failed ? "bodyStrong" : "body"}
        color={failed ? values.danger : roles.onSurfaceVariant}
        style={styles.center}
        accessibilityRole={failed ? "alert" : undefined}
      >
        {message}
      </Text>
      {action ? <MaterialButton kind="tonal" label={action.label} onPress={action.onPress} /> : null}
      {detail ? (
        <Text variant="caption" color={roles.onSurfaceVariant} selectable>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

/** "Couldn’t load …" with Try again and the reference the failure was logged under. */
export function FailedNotice({ what, reference, onRetry }: { what: string; reference: string; onRetry: () => void }) {
  return (
    <Notice
      tone="failed"
      message={`Couldn’t load ${what}.`}
      detail={`Reference: ${reference}`}
      action={{ label: "Try again", onPress: onRetry }}
    />
  );
}

/** Android's own progress ring, named for a screen reader. */
export function LoadingRing({ label }: { label: string }) {
  const { values } = useMaterial();
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={styles.loading}>
      <ActivityIndicator size="large" color={values.clay} />
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { borderRadius: radius.pill, overflow: "hidden" },
  button: {
    minHeight: ANDROID_TARGET,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { paddingHorizontal: space.md },
  off: { opacity: 0.5 },
  center: { textAlign: "center" },
  notice: {
    alignItems: "center",
    gap: space.md,
    padding: space.xl,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  loading: { paddingVertical: space.xxl, alignItems: "center" },
});
