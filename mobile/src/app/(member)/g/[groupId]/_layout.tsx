import { useFocusEffect, useLocalSearchParams, useRouter, useSegments, type Href } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useCallback, useEffect } from "react";

import { GroupContext } from "@/member/GroupContext";
import { groupSwitch } from "@/member/groupSwitch";
import { useMember } from "@/member/MemberContext";
import { activeGroup } from "@/services";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Screen } from "@/ui/Screen";
import { Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

export default function GroupTabs() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { viewer, groups, refreshing } = useMember();
  const router = useRouter();
  const group = groups.find((g) => g.groupId === groupId);
  const segments: string[] = useSegments();
  const inTabs = segments.includes("g");
  const onCalendar = segments.includes("calendar");

  useEffect(() => {
    // A notification can open another of the member's groups; it becomes the active one.
    if (group) void activeGroup.select(group.groupId);
  }, [group]);

  useFocusEffect(
    useCallback(() => {
      // The choice waits until the sheet's own route has gone, so the tab it was made from is known.
      if (!inTabs) return;
      const chosen = groupSwitch.take();
      if (chosen?.kind === "group" && chosen.groupId !== groupId) router.replace(`/g/${chosen.groupId}` as Href);
      // Home and Calendar show All groups. Chosen from Calendar it stays there; from another tab it brings Home forward.
      else if (chosen?.kind === "all" && !onCalendar) router.navigate(`/g/${groupId}` as Href);
      else if (chosen?.kind === "find") router.push("/find-a-group");
    }, [groupId, router, inTabs, onCalendar]),
  );

  // A group joined from a link is in the groups being read again, not yet in the ones on screen.
  if (!group && refreshing) {
    return (
      <Screen>
        <Loading rows={1} label="Loading your groups" />
      </Screen>
    );
  }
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
      <NativeTabs tintColor={colors.clayText} minimizeBehavior="onScrollDown">
        <NativeTabs.Trigger name="(home)" testID="tab-home">
          <NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="calendar" testID="tab-calendar">
          <NativeTabs.Trigger.Icon sf="calendar" />
          <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="prayer" testID="tab-prayer">
          {/* Praying hands with the symbol's sparkle layer left out; scripts/app-images.swift draws them. */}
          <NativeTabs.Trigger.Icon
            src={{ default: require("../../../../../assets/tabs/prayer.png"), selected: require("../../../../../assets/tabs/prayer-selected.png") }}
            renderingMode="template"
          />
          <NativeTabs.Trigger.Label>Prayer</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="directory" testID="tab-directory">
          <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} />
          <NativeTabs.Trigger.Label>Directory</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="group" testID="tab-group">
          <NativeTabs.Trigger.Icon sf={{ default: "square.grid.2x2", selected: "square.grid.2x2.fill" }} />
          <NativeTabs.Trigger.Label>Group</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </GroupContext.Provider>
  );
}
