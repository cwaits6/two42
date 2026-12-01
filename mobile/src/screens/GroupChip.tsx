import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { groupInitials } from "@/shared/groups";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

/** The group's name in the header; it opens the group switcher. */
export function GroupChip() {
  const { group } = useGroup();
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${group.name}. Switch group`}
      onPress={() => router.push("/switch-group")}
      style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}
      testID="group-chip"
    >
      <View style={[styles.tile, { backgroundColor: group.color }]}>
        <Text variant="eyebrow" color={colors.white} maxFontSizeMultiplier={1.2}>
          {groupInitials(group.name)}
        </Text>
      </View>
      <Text variant="bodyStrong" numberOfLines={1} maxFontSizeMultiplier={1.4} style={styles.name}>
        {group.name}
      </Text>
      <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: MIN_TARGET, maxWidth: 280 },
  tile: { width: 30, height: 30, borderRadius: radius.sm / 1.5, alignItems: "center", justifyContent: "center" },
  name: { flexShrink: 1 },
});
