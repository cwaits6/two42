import { Stack, useLocalSearchParams } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { AnnouncementBody } from "@/screens/AnnouncementDetail";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function AnnouncementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(
    () => backend.announcement(viewer, group.groupId, id),
    [group.groupId, id],
    "/g/[groupId]/announcements/[id]",
  );
  return (
    <>
      <Stack.Screen options={{ title: "Announcement", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={1} label="Loading the announcement" /> : null}
        {state.status === "failed" ? <Failed what="the announcement" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !state.data ? (
          <Empty message="This announcement isn’t available. It may have been deleted." />
        ) : null}
        {state.status === "ready" && state.data ? <AnnouncementBody announcement={state.data} zone={viewer.timeZone} /> : null}
      </Screen>
    </>
  );
}
