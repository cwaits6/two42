import { StyleSheet, View } from "react-native";

import { CANCELLED_LABEL } from "@/shared/cancelled";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Text } from "./Text";

/** The word that marks a cancelled date beside or over its title. */
export function CancelledLabel() {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.label}>
      <Text variant="label" color={colors.danger}>
        {CANCELLED_LABEL}
      </Text>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    label: {
      alignSelf: "flex-start",
      backgroundColor: colors.dangerTint,
      borderRadius: radius.pill,
      paddingHorizontal: space.sm,
      paddingVertical: 2,
    },
  }),
);
