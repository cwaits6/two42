import { Pressable, StyleSheet, View } from "react-native";

import type { GroupMembership } from "@/data/types";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

/** The all-groups calendar's "Showing" row: a toggle per group, and Show all once any is hidden. */
export function ShowingFilter({
  groups,
  visibleGroupIds,
  onToggle,
  onShowAll,
}: {
  groups: readonly GroupMembership[];
  visibleGroupIds: ReadonlySet<string>;
  onToggle: (groupId: string) => void;
  onShowAll: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const anyHidden = groups.some((group) => !visibleGroupIds.has(group.groupId));
  return (
    <View style={styles.row} accessibilityLabel="Showing" testID="calendar-showing">
      <Text variant="label" color={colors.muted} style={styles.label}>
        Showing
      </Text>
      {groups.map((group) => {
        const visible = visibleGroupIds.has(group.groupId);
        return (
          <Pressable
            key={group.groupId}
            testID={`showing-${group.groupId}`}
            accessibilityRole="button"
            accessibilityLabel={group.name}
            accessibilityState={{ selected: visible }}
            accessibilityHint={visible ? "Hides this group's events" : "Shows this group's events"}
            onPress={() => onToggle(group.groupId)}
            style={({ pressed }) => [styles.chip, !visible && styles.hidden, pressed && styles.pressed]}
          >
            <View style={[styles.dot, { backgroundColor: group.color }]} />
            <Text variant="label" color={visible ? colors.espresso : colors.muted} style={[styles.name, !visible && styles.struck]}>
              {group.name}
            </Text>
          </Pressable>
        );
      })}
      {anyHidden ? (
        <Pressable
          accessibilityRole="button"
          onPress={onShowAll}
          style={({ pressed }) => [styles.showAll, pressed && { opacity: 0.7 }]}
        >
          <Text variant="label" color={colors.clayText}>
            Show all
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm },
    label: { marginRight: space.xs },
    chip: {
      minHeight: MIN_TARGET,
      maxWidth: "100%",
      flexDirection: "row",
      alignItems: "center",
      gap: space.sm,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.card,
    },
    hidden: { borderStyle: "dashed", backgroundColor: "transparent" },
    pressed: { backgroundColor: colors.panel },
    dot: { width: 10, height: 10, borderRadius: 5 },
    name: { flexShrink: 1 },
    struck: { textDecorationLine: "line-through" },
    showAll: { minHeight: MIN_TARGET, justifyContent: "center", paddingHorizontal: space.md },
  }),
);
