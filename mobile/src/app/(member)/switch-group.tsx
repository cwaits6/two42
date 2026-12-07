import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { ScrollView, StyleSheet, View } from "react-native";

import { offersAllGroups } from "@/groups/activeGroup";
import { groupSwitch } from "@/member/groupSwitch";
import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { useStore } from "@/shared/store";
import { colors, radius, space } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

export default function SwitchGroup() {
  const { groups } = useMember();
  const lastGroup = useStore(activeGroup);
  const all = useStore(activeGroup.allGroups) && offersAllGroups(groups);
  const current = all ? null : lastGroup;
  const router = useRouter();
  const check = <SymbolView name="checkmark" size={18} tintColor={colors.clayText} />;

  async function choose(groupId: string) {
    await activeGroup.select(groupId);
    await activeGroup.showAll(false);
    groupSwitch.choose(groupId);
    router.back();
  }

  async function chooseAll() {
    await activeGroup.showAll(true);
    groupSwitch.chooseAll();
    router.back();
  }

  function findAGroup() {
    groupSwitch.findAGroup();
    router.back();
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text variant="title">Switch group</Text>
      {offersAllGroups(groups) ? (
        <RowGroup>
          <Row
            testID="group-row-all"
            icon="square.grid.2x2"
            label="All groups"
            detail="Home and Calendar for every group"
            selected={all}
            onPress={() => void chooseAll()}
            trailing={all ? check : undefined}
          />
        </RowGroup>
      ) : null}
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
                <Text variant="eyebrow" color={groupTextColor(group.color)} maxFontSizeMultiplier={1.2}>
                  {groupInitials(group.name)}
                </Text>
              </View>
            }
            trailing={group.groupId === current ? check : undefined}
          />
        ))}
      </RowGroup>
      <RowGroup>
        <Row icon="magnifyingglass" label="Find a group" onPress={findAGroup} />
      </RowGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 0, backgroundColor: colors.paper },
  content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
  tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
});
