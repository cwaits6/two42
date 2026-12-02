import { Stack, type Href } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { AnnouncementCard } from "@/screens/AnnouncementCard";
import { AnnouncementBody } from "@/screens/AnnouncementDetail";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

export default function Announcements() {
  const { viewer, group } = useGroup();
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.announcements(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/announcements",
  );
  const selection = useSelection<string>((id) => `/g/${group.groupId}/announcements/${id}` as Href);
  const list = state.status === "ready" ? state.data : [];
  const open = list.find((a) => a.id === selection.selected) ?? null;

  return (
    <>
      <Stack.Screen options={{ title: "Announcements" }} />
      <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          {`News and updates for ${group.name}.`}
        </Text>
        {state.status === "loading" ? <Loading label="Loading announcements" /> : null}
        {state.status === "failed" ? <Failed what="announcements" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && list.length === 0 ? <Empty message="No announcements yet." /> : null}
        {list.length > 0 ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose an announcement to read it here."
            list={list.map((announcement) => (
              <AnnouncementCard
                key={announcement.id}
                announcement={announcement}
                zone={viewer.timeZone}
                selected={announcement.id === selection.selected}
                onPress={() => selection.open(announcement.id)}
              />
            ))}
            detail={
              open ? (
                <DetailPane>
                  <Card>
                    <AnnouncementBody announcement={open} zone={viewer.timeZone} />
                  </Card>
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}
