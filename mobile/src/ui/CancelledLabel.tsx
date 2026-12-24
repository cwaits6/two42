import { StyleSheet, View } from "react-native";

import { CANCELLED_LABEL } from "@/shared/cancelled";
import { colors, radius, space } from "@/theme/tokens";

import { Text } from "./Text";

/** The word that marks a cancelled date beside or over its title. */
export function CancelledLabel() {
  return (
    <View style={styles.label}>
      <Text variant="label" color={colors.danger}>
        {CANCELLED_LABEL}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    alignSelf: "flex-start",
    backgroundColor: colors.dangerTint,
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
});
