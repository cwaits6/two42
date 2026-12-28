import { Stack, useLocalSearchParams, useNavigation, useRouter } from "expo-router";

import { useGroup } from "@/member/GroupContext";
import { PrayerActions } from "@/screens/PrayerActions";
import { PrayerDetail } from "@/screens/PrayerDetail";
import { commentPoster } from "@/screens/commentPoster";
import { useBlockChanges } from "@/screens/messages/blocks";
import { usePrayerActions } from "@/screens/usePrayerActions";
import { usePrayerReports } from "@/screens/usePrayerReports";
import { usePraying } from "@/screens/usePraying";
import { backend } from "@/services";
import { keepUnread } from "@/shared/keepUnread";
import { untilRead } from "@/shared/untilRead";
import { useKeptLoad } from "@/shared/useKeptLoad";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";

export default function PrayerRequest() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const navigation = useNavigation();
  const { state: read, reload, updateData, reread, confirmed, stale } = useKeptLoad(
    "prayerBoard",
    () => backend.prayerBoard(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/group/prayer/[id]",
    { merge: keepUnread },
  );
  const state = untilRead({ state: read, confirmed, stale }, (board) => !board.requests.some((row) => row.id === requestId));
  const rows = state.status === "ready" ? state.data.requests : [];
  const comments = state.status === "ready" ? state.data.comments : null;
  const praying = usePraying(viewer, (change) => updateData((board) => ({ ...board, requests: change(board.requests) })));
  const addComment = commentPoster(viewer, group.groupId, updateData);
  const actions = usePrayerActions(group.groupId, updateData);
  const reports = usePrayerReports(group.name);
  useBlockChanges(reread);
  const request = rows.find((row) => row.id === requestId);

  return (
    <>
      <Stack.Screen options={{ title: "Request" }} />
      {request ? (
        <PrayerActions
          request={request}
          placement="header"
          onToggleAnswered={() => void actions.toggleAnswered(request)}
          onReport={() => reports.reportRequest(request)}
          onDelete={() =>
            actions.deleteRequest(request, () => {
              // The member may have left the page while the delete was in flight; back would close the next one.
              if (navigation.isFocused()) router.back();
            })
          }
        />
      ) : null}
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
            onDeleteComment={actions.deleteComment}
            onReportComment={reports.reportComment}
          />
        ) : null}
      </Screen>
    </>
  );
}
