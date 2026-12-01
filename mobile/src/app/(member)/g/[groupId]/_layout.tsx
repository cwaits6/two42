import { useLocalSearchParams, useRouter } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useEffect } from "react";

import { GroupContext } from "@/member/GroupContext";
import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export default function GroupTabs() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { viewer, groups } = useMember();
  const router = useRouter();
  const group = groups.find((g) => g.groupId === groupId);

  useEffect(() => {
    // A notification can open another of the member's groups; it becomes the active one.
    if (group) void activeGroup.select(group.groupId);
  }, [group]);

  if (!viewer || !group) {
    return (
      <Screen>
        <Card>
          <Text variant="title">This group isn’t one of yours</Text>
          <Text variant="body" color={colors.subtle}>
            You may have left it, or the link was for someone else.
          </Text>
          <Button label="Go to my groups" onPress={() => router.replace("/")} />
        </Card>
      </Screen>
    );
  }

  return (
    <GroupContext.Provider value={{ viewer, group }}>
      {/* A minimised tab bar hides every tab but the current one, so the tabs stay labelled while a page scrolls. */}
      <NativeTabs tintColor={colors.clay} minimizeBehavior="never">
        <NativeTabs.Trigger name="(home)">
          <NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="calendar">
          <NativeTabs.Trigger.Icon sf="calendar" />
          <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="prayer">
          <NativeTabs.Trigger.Icon sf={{ default: "hands.sparkles", selected: "hands.sparkles.fill" }} />
          <NativeTabs.Trigger.Label>Prayer</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="directory">
          <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} />
          <NativeTabs.Trigger.Label>Directory</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="more">
          <NativeTabs.Trigger.Icon sf="ellipsis.circle" />
          <NativeTabs.Trigger.Label>More</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </GroupContext.Provider>
  );
}
