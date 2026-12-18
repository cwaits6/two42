import { Pressable, StyleSheet } from "react-native";

import { space } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { showActionSheet } from "./actionSheet";
import type { AddFabProps } from "./AddFab";
import { Icon } from "./Icon";
import { MATERIAL_ITEM, materialRoles } from "./material";
import { Text } from "./Text";

export type { AddChoice, AddFabProps } from "./AddFab";

/** How far the button sits from the page's bottom and right edges. */
export const FAB_MARGIN = space.lg;

/**
 * The page's Add action as a Material extended floating button at the bottom
 * right, with the iPhone button's own words. An Add that is a menu on iPhone
 * offers the same choices from the bottom of the screen.
 */
export function AddFab({ label, onPress, choices }: AddFabProps) {
  const roles = materialRoles(useScheme().values);
  const press = () => {
    if (!choices) return onPress();
    showActionSheet(
      { title: label, options: [...choices.map((choice) => choice.label), "Cancel"], cancelButtonIndex: choices.length },
      (index) => choices[index]?.onPress(),
    );
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={press}
      android_ripple={{ color: roles.scrim }}
      style={[styles.fab, { backgroundColor: roles.primaryContainer }]}
      testID="add-fab"
    >
      <Icon name="add" size={24} tintColor={roles.onPrimaryContainer} />
      <Text variant="label" color={roles.onPrimaryContainer} maxFontSizeMultiplier={1.5} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: "absolute",
    right: FAB_MARGIN,
    bottom: FAB_MARGIN,
    zIndex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: MATERIAL_ITEM,
    minWidth: 80,
    paddingHorizontal: space.lg,
    borderRadius: space.lg,
    overflow: "hidden",
    elevation: 6,
  },
});
