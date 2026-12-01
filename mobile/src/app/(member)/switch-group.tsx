import { useNavigation } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ScrollView, StyleSheet, View } from "react-native";

import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { groupInitials } from "@/shared/groups";
import { openWeb } from "@/shared/openWeb";
import { useStore } from "@/shared/store";
import { colors, radius, space } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

/** The member stack, narrowed to the one call this sheet makes on it. */
type MemberStack = {
  reset(state: { index: number; routes: { name: "g/[groupId]"; params: { groupId: string } }[] }): void;
};

export default function SwitchGroup() {
  const { groups } = useMember();
  const current = useStore(activeGroup);
  const navigation = useNavigation<MemberStack>();

  async function choose(groupId: string) {
    await activeGroup.select(groupId);
    // One reset of the member stack closes the sheet and drops the old group together.
    // A dismiss followed by a replace could leave the sheet open when a tab's own
    // stack held history, because each action resolved its target navigator on its own.
    navigation.reset({ index: 0, routes: [{ name: "g/[groupId]", params: { groupId } }] });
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
