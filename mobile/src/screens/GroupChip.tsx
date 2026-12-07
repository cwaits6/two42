import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { useHeaderColors } from "@/theme/useHeaderColors";
import { Text } from "@/ui/Text";

/**
 * The group's name, or All groups, at the left of a tab's header; it opens the
 * group switcher. `maxWidth` is the room the header's other buttons leave, so a
 * long name is cut short instead of running under them. It is only ever shown
 * in a header toolbar view, so its text takes the header's plain colors.
 */
export function GroupChip({ all = false, maxWidth = 280 }: { all?: boolean; maxWidth?: number }) {
  const { group } = useGroup();
  const router = useRouter();
  const header = useHeaderColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={all ? "Switch group. Showing all groups" : `${group.name}. Switch group`}
      onPress={() => router.push("/switch-group")}
      style={({ pressed }) => [styles.chip, { maxWidth }, pressed && { opacity: 0.7 }]}
      testID="group-chip"
    >
      {all ? null : (
        <View style={[styles.tile, { backgroundColor: group.color }]}>
          <Text variant="eyebrow" color={groupTextColor(group.color)} maxFontSizeMultiplier={1.2}>
            {groupInitials(group.name)}
          </Text>
        </View>
      )}
      <Text variant="bodyStrong" color={header.text} numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.name}>
        {all ? "All groups" : group.name}
      </Text>
      <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: space.sm, height: MIN_TARGET },
  tile: { width: 30, height: 30, borderRadius: radius.sm / 1.5, alignItems: "center", justifyContent: "center" },
  name: { flexShrink: 1 },
});
