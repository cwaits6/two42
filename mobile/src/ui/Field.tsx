import type { Ref } from "react";
import { StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { fonts, MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Text } from "./Text";

export function Field({
  label,
  error,
  hint,
  style,
  multiline,
  ref,
  ...props
}: TextInputProps & { label: string; error?: string | null; hint?: string; ref?: Ref<TextInputInstance> }) {
  const colors = useColors();
  const styles = useStyles();
  return (
      <View style={styles.wrap}>
        <Text variant="label" color={colors.subtle}>
          {label}
        </Text>
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.muted}
          multiline={multiline}
          style={[styles.input, multiline && styles.multiline, !!error && styles.invalid, style]}
          {...props}
        />
        {error ? (
          <Text variant="caption" color={colors.danger}>
            {error}
          </Text>
        ) : hint ? (
          <Text variant="caption" color={colors.muted}>
            {hint}
          </Text>
        ) : null}
      </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    wrap: { gap: space.xs },
    input: {
      minHeight: MIN_TARGET + 8,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontFamily: fonts.body,
      fontSize: 17,
      color: colors.espresso,
    },
    multiline: { minHeight: 120, textAlignVertical: "top" },
    invalid: { borderColor: colors.danger },
  }),
);
