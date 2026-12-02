import { Stack, useLocalSearchParams } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { ItemGroupScope } from "@/member/ItemGroupScope";
import { AnnouncementBody } from "@/screens/AnnouncementDetail";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

function AnnouncementInGroup({ id }: { id: string }) {
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(
    () => backend.announcement(viewer, group.groupId, id),
    [group.groupId, id],
    "/g/[groupId]/in/[inGroupId]/announcement/[id]",
  );
  if (state.status === "loading") return <Loading rows={1} label="Loading the announcement" />;
  if (state.status === "failed") return <Failed what="the announcement" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This announcement isn’t available. It may have been deleted." />;
  return <AnnouncementBody announcement={state.data} zone={viewer.timeZone} />;
}

export default function AnnouncementInGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Announcement" }} />
      <Screen>
        <ItemGroupScope>
          <AnnouncementInGroup id={id} />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
