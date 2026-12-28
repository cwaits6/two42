import { useRouter, type Href } from "expo-router";

import type { GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { useGroupAreas } from "@/screens/groupAreas";
import { useBlockChanges } from "@/screens/messages/blocks";
import { TabHeader } from "@/screens/TabHeader";
import { backend } from "@/services";
import { keepWhenUnread } from "@/shared/keepUnread";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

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
  const { state, refresh, refreshing } = useKeptLoad(
    "waitingJoinRequests",
    () => (settings ? backend.waitingJoinRequests(viewer, group.groupId) : Promise.resolve(null)),
    [group.groupId, settings],
    "/g/[groupId]/group",
    { merge: keepWhenUnread },
  );
  const waiting = state.status === "ready" ? state.data : null;
  // A hint too: the row is there before the count, and without it when the count fails.
  const prayer = useKeptLoad("newPrayerCount", () => backend.newPrayerCount(viewer, group.groupId), [group.groupId], "/g/[groupId]/group", {
    merge: keepWhenUnread,
  });
  const newPrayers = prayer.state.status === "ready" ? prayer.state.data : null;
  // Read afresh, so a failed read shows no count rather than one that still counts a blocked person's requests.
  useBlockChanges(prayer.reload);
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
          {areas.groupChat ? (
            <Row
              icon="message"
              label="Group chat"
              // The Messages list goes beneath the chat, so Back from it lands there.
              onPress={() => router.push(`${base}/messages/${areas.groupChat}` as Href, { withAnchor: true })}
              testID="group-chat"
            />
          ) : null}
          <Row
            icon="prayer"
            label="Prayer"
            count={prayerDetail(newPrayers)}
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
              count={settingsDetail(waiting)}
              onPress={() => router.push(`${base}/group/settings` as Href)}
              testID="group-settings"
            />
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
