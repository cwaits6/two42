import { useFocusEffect, useLocalSearchParams, useRouter, useSegments, type Href } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useCallback, useEffect } from "react";

import { GroupContext } from "@/member/GroupContext";
import { GroupDrawer } from "@/member/GroupDrawer";
import { groupSwitch } from "@/member/groupSwitch";
import { useMember } from "@/member/MemberContext";
import { markMessagesChanged, useMessagesEnabled, useMessagesTab } from "@/screens/messages/messagesState";
import { activeGroup, backend } from "@/services";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { tabIcon } from "@/ui/Icon";
import { Screen } from "@/ui/Screen";
import { Loading } from "@/ui/States";
import { useTabBarProps } from "@/ui/tabBar";
import { Text } from "@/ui/Text";

export default function GroupTabs() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const { viewer, groups, refreshing } = useMember();
  const router = useRouter();
  const group = groups.find((g) => g.groupId === groupId);
  const segments: string[] = useSegments();
  const inTabs = segments.includes("g");
  const onCalendar = segments.includes("calendar");
  const inConversation = segments.includes("messages") && segments.includes("[conversationId]");
  const messagesOn = useMessagesEnabled(viewer);
  const messagesTab = useMessagesTab(viewer);
  const tabBar = useTabBarProps();

  useEffect(() => {
    if (!viewer || !messagesOn) return;
    return backend.watchMessages(viewer, markMessagesChanged);
  }, [viewer, messagesOn]);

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
      <GroupDrawer>
        {/* A conversation fills the screen, with its text box where the tab bar was. */}
        <NativeTabs tintColor={colors.clayText} minimizeBehavior="onScrollDown" hidden={inConversation} {...tabBar}>
          <NativeTabs.Trigger name="(home)" testID="tab-home">
            <NativeTabs.Trigger.Icon {...tabIcon("home", "homeFilled")} />
            <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="calendar" testID="tab-calendar">
            <NativeTabs.Trigger.Icon {...tabIcon("calendar")} />
            <NativeTabs.Trigger.Label>Calendar</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="messages" hidden={!messagesTab} testID="tab-messages">
            <NativeTabs.Trigger.Icon {...tabIcon("message", "messageFilled")} />
            <NativeTabs.Trigger.Label>Messages</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="directory" testID="tab-directory">
            <NativeTabs.Trigger.Icon {...tabIcon("people", "peopleFilled")} />
            <NativeTabs.Trigger.Label>Directory</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name="group" testID="tab-group">
            <NativeTabs.Trigger.Icon {...tabIcon("grid", "gridFilled")} />
            <NativeTabs.Trigger.Label>Group</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        </NativeTabs>
      </GroupDrawer>
    </GroupContext.Provider>
  );
}
