import { Stack, useLocalSearchParams } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { PrayerDetail } from "@/screens/PrayerDetail";
import { usePraying } from "@/screens/usePraying";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function PrayerRequest() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const { viewer, group } = useGroup();
  const { state, reload, setData } = useLoad(
    () => backend.prayerWall(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/prayer/[id]",
  );
  const rows = state.status === "ready" ? state.data : [];
  const praying = usePraying(viewer, rows, setData);
  const request = rows.find((row) => row.id === requestId);

  return (
    <>
      <Stack.Screen options={{ title: "Request", headerLargeTitleEnabled: false }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={1} label="Loading the request" /> : null}
        {state.status === "failed" ? <Failed what="the request" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !request ? <Empty message="This request isn’t available. It may have been deleted." /> : null}
        {request ? (
          <PrayerDetail
            request={request}
            zone={viewer.timeZone}
            busy={praying.busyId === request.id}
            onTogglePraying={() => praying.toggle(request)}
          />
        ) : null}
      </Screen>
    </>
  );
}
