import { StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Icon, type IconName } from "@/ui/Icon";
import { Text } from "@/ui/Text";

/** A short label on a card, such as "New to two42", in the app's pill style. */
export function Tag({ label, icon, testID }: { label: string; icon?: IconName; testID?: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.tag} testID={testID}>
      {icon ? <Icon name={icon} size={14} tintColor={colors.espresso} /> : null}
      <Text variant="label">{label}</Text>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    tag: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: space.xs,
      borderRadius: radius.pill,
      backgroundColor: colors.panel,
      paddingHorizontal: space.md,
      paddingVertical: 2,
    },
  }),
);
