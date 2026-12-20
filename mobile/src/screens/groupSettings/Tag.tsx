import { StyleSheet, View } from "react-native";

import { colors, radius, space } from "@/theme/tokens";
import { Icon, type IconName } from "@/ui/Icon";
import { Text } from "@/ui/Text";

/** A short label on a card, such as "New to two42", in the app's pill style. */
export function Tag({ label, icon, testID }: { label: string; icon?: IconName; testID?: string }) {
  return (
    <View style={styles.tag} testID={testID}>
      {icon ? <Icon name={icon} size={14} tintColor={colors.espresso} /> : null}
      <Text variant="label">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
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
});
