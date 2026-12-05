import { useRouter, type Href } from "expo-router";

import type { GroupMembership } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { TabHeader } from "@/screens/TabHeader";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { useLoad } from "@/shared/useLoad";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";

/** "On the web", with the requests to join waiting; nothing is added at zero or when they couldn't be counted. */
export function settingsDetail(waiting: number | null): string {
  return waiting ? `On the web · ${waiting} waiting` : "On the web";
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

  return (
    <>
      <TabHeader title="Group" />
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <RowGroup title={group.name}>
          <Row icon="megaphone" label="Announcements" onPress={() => router.push(`${base}/announcements` as Href)} />
          <Row icon="book" label="Lessons" onPress={() => router.push(`${base}/group/lessons` as Href)} testID="group-lessons" />
          <Row icon="gift" label="Give" onPress={() => router.push(`${base}/group/give` as Href)} testID="group-give" />
          <Row icon="info.circle" label="About" detail="On the web" onPress={() => openWeb(`${base}/about`)} />
        </RowGroup>
        {settings ? (
          <RowGroup title="Leader">
            <Row
              icon="gearshape"
              label="Group settings"
              detail={settingsDetail(waiting)}
              onPress={() => openWeb(`${base}/settings`)}
              testID="group-settings"
            />
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}
