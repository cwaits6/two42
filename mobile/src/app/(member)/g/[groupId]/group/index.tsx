import { useRouter, type Href } from "expo-router";
import { Image, StyleSheet } from "react-native";

import type { GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useGroupAreas } from "@/screens/groupAreas";
import { TabHeader } from "@/screens/TabHeader";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import {  } from "@/ui/Icon";

/** The requests to join waiting; nothing at zero or when they couldn't be counted. */
export function settingsDetail(waiting: number | null): string | null {
  return waiting ? `${waiting} waiting` : null;
}

/** The new prayer requests; nothing at zero or when they couldn't be counted. */
export function prayerDetail(fresh: number | null): string | null {
  return fresh ? `${fresh} new` : null;
}

/** Whether the viewer opens any part of Group settings, by the web's rule: leaders, or the Members or Teams permission. */
export function opensGroupSettings(group: Pick<GroupMembership, "isLeader" | "permissions">): boolean {
  return group.isLeader || group.permissions.includes("members") || group.permissions.includes("teams");
}

export default function Group() {
  const { viewer, group } = useGroup();
  const settings = opensGroupSettings(group);
  const router = useRouter();
  const base = `/g/${group.groupId}`;
  // The count is a hint beside one row, so the page never waits on it or fails with it.
  const { state, refresh, refreshing } = useLoad(
    () => (settings ? backend.waitingJoinRequests(viewer, group.groupId) : Promise.resolve(null)),
    [group.groupId, settings],
    "/g/[groupId]/group",
  );
  const waiting = state.status === "ready" ? state.data : null;
  // A hint too: the row is there before the count, and without it when the count fails.
  const prayer = useLoad(() => backend.newPrayerCount(viewer, group.groupId), [group.groupId], "/g/[groupId]/group");
  const newPrayers = prayer.state.status === "ready" ? prayer.state.data : null;
  const areas = useGroupAreas(refreshing);

  return (
    <>
      <TabHeader title="Group" />
      <Screen
        onRefresh={() => {
          refresh();
          prayer.refresh();
        }}
        refreshing={refreshing}
      >
        <RowGroup title={group.name}>
          <Row
            // Praying hands with the symbol's sparkle layer left out; scripts/app-images.swift draws them.
            leading={<Image source={require("../../../../../../assets/tabs/prayer.png")} style={styles.prayerIcon} />}
            label="Prayer"
            detail={prayerDetail(newPrayers)}
            onPress={() => router.push(`${base}/group/prayer` as Href)}
            testID="group-prayer"
          />
          <Row icon="megaphone" label="Announcements" onPress={() => router.push(`${base}/announcements` as Href)} />
          <Row icon="book" label="Lessons" onPress={() => router.push(`${base}/group/lessons` as Href)} testID="group-lessons" />
          {areas.serving ? (
            <Row icon="handRaised" label="Serving" onPress={() => router.push(`${base}/group/serving` as Href)} testID="group-serving" />
          ) : null}
          {areas.supperClub ? (
            <Row icon="dining" label="Supper club" onPress={() => router.push(`${base}/group/supper-club` as Href)} testID="group-supper-club" />
          ) : null}
          <Row icon="gift" label="Give" onPress={() => router.push(`${base}/group/give` as Href)} testID="group-give" />
          <Row icon="info" label="About" onPress={() => router.push(`${base}/group/about` as Href)} />
        </RowGroup>
        {settings ? (
          <RowGroup title="Leader">
            <Row
              icon="settings"
              label="Group settings"
              detail={settingsDetail(waiting)}
              onPress={() => router.push(`${base}/group/settings` as Href)}
              testID="group-settings"
            />
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  prayerIcon: { width: 22, height: 22, tintColor: colors.clayText },
});
