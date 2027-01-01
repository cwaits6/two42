import { useRouter } from "expo-router";
import { useRef } from "react";
import { Icon } from "@/ui/Icon";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { offersAllGroups } from "@/groups/activeGroup";
import { groupSwitch } from "@/member/groupSwitch";
import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { groupTextColor } from "@/shared/groupSettings";
import { groupInitials } from "@/shared/groups";
import { useStore } from "@/shared/store";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

export default function SwitchGroup() {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const content = [styles.content, Platform.OS === "android" && { paddingBottom: space.lg + insets.bottom }];
  const { groups } = useMember();
  const lastGroup = useStore(activeGroup);
  const all = useStore(activeGroup.allGroups) && offersAllGroups(groups);
  const current = all ? null : lastGroup;
  const router = useRouter();
  const check = <Icon name="check" size={18} tintColor={colors.clayText} />;

  // A second tap while the sheet closes would go back again, on the page beneath.
  const closing = useRef(false);

  function close(handOver: () => void) {
    if (closing.current) return;
    closing.current = true;
    handOver();
    router.back();
  }

  const choose = (groupId: string) =>
    close(() => {
      activeGroup.select(groupId);
      activeGroup.showAll(false);
      groupSwitch.choose(groupId);
    });

  const chooseAll = () =>
    close(() => {
      activeGroup.showAll(true);
      groupSwitch.chooseAll();
    });

  const findAGroup = () => close(groupSwitch.findAGroup);

  return (
    <ScrollView style={styles.page} contentContainerStyle={content}>
      <Text variant="title">Switch group</Text>
      {offersAllGroups(groups) ? (
        <RowGroup>
          <Row
            testID="group-row-all"
            icon="grid"
            label="All groups"
            detail="Home and Calendar for every group"
            selected={all}
            onPress={chooseAll}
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
        <Row icon="search" label="Find a group" onPress={findAGroup} />
      </RowGroup>
    </ScrollView>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flexGrow: 0, backgroundColor: colors.paper },
    content: { padding: space.lg, paddingTop: space.xl, gap: space.lg },
    tile: { width: 36, height: 36, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  }),
);
