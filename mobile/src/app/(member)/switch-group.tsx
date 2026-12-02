import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ScrollView, StyleSheet, View } from "react-native";

import { groupSwitch } from "@/member/groupSwitch";
import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { groupInitials } from "@/shared/groups";
import { openWeb } from "@/shared/openWeb";
import { useStore } from "@/shared/store";
import { colors, radius, space } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

export default function SwitchGroup() {
  const { groups } = useMember();
  const current = useStore(activeGroup);
  const router = useRouter();

  async function choose(groupId: string) {
    await activeGroup.select(groupId);
    groupSwitch.choose(groupId);
    router.back();
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text variant="title">Switch group</Text>
      <RowGroup title="Your groups">
        {groups.map((group) => (
          <Row
            key={group.groupId}
            testID={`group-row-${group.groupId}`}
            label={group.name}
            detail={group.isLeader ? "Leader" : null}
            selected={group.groupId === current}
            onPress={() => choose(group.groupId)}
            leading={
              <View style={[styles.tile, { backgroundColor: group.color }]}>
                <Text variant="eyebrow" color={colors.white} maxFontSizeMultiplier={1.2}>
                  {groupInitials(group.name)}
                </Text>
              </View>
            }
            trailing={
              group.groupId === current ? <SymbolView name="checkmark" size={18} tintColor={colors.clayText} /> : undefined
            }
          />
        ))}
      </RowGroup>
      <RowGroup>
        <Row icon="magnifyingglass" label="Find a group" onPress={() => openWeb("/find-a-group")} />
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 0, backgroundColor: colors.paper },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
});
