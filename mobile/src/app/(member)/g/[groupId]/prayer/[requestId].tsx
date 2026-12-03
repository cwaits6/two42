import { Stack, useLocalSearchParams } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { PrayerDetail } from "@/screens/PrayerDetail";
import { commentPoster } from "@/screens/commentPoster";
import { usePraying } from "@/screens/usePraying";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function PrayerRequest() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const { viewer, group } = useGroup();
  const { state, reload, updateData } = useLoad(
    () => backend.prayerBoard(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/prayer/[id]",
  );
  const rows = state.status === "ready" ? state.data.requests : [];
  const comments = state.status === "ready" ? state.data.comments : null;
  const praying = usePraying(viewer, (change) => updateData((board) => ({ ...board, requests: change(board.requests) })));
  const addComment = commentPoster(viewer, group.groupId, updateData);
  const request = rows.find((row) => row.id === requestId);

  return (
    <>
      <Stack.Screen options={{ title: "Request" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={1} label="Loading the request" /> : null}
        {state.status === "failed" ? <Failed what="the request" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !request ? <Empty message="This request isn’t available. It may have been deleted." /> : null}
        {request ? (
          <PrayerDetail
            request={request}
            zone={viewer.timeZone}
            busy={praying.busy(request.id)}
            onTogglePraying={() => praying.toggle(request)}
            comments={comments && (comments[request.id] ?? [])}
            onComment={(comment) => addComment(request.id, comment)}
          />
        ) : null}
      </Screen>
    </>
  );
}
