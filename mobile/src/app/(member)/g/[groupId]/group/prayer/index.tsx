import { Stack, useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Pressable, StyleSheet } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { PrayerActions } from "@/screens/PrayerActions";
import { PrayerCard } from "@/screens/PrayerCard";
import { PrayerDetail } from "@/screens/PrayerDetail";
import { commentPoster } from "@/screens/commentPoster";
import { matchesPrayerSearch } from "@/screens/prayerRules";
import { useBlockChanges } from "@/screens/messages/blocks";
import { usePrayerActions } from "@/screens/usePrayerActions";
import { usePrayerReports } from "@/screens/usePrayerReports";
import { usePraying } from "@/screens/usePraying";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { adaptiveRowStyle, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Avatar } from "@/ui/Avatar";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { useSearchColors } from "@/ui/searchColors";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { useCardStyles } from "@/ui/Card";

type Filter = "all" | "mine" | "answered";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "mine", label: "My requests" },
  { value: "answered", label: "Answered" },
];

const EMPTY: Record<Filter, string> = {
  all: "No prayer requests yet.",
  mine: "You haven’t shared a request in this group.",
  answered: "No answered requests yet.",
};

export default function Prayer() {
  const colors = useColors();
  const cardStyles = useCardStyles();
  const searchColors = useSearchColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const { state, refresh, refreshing, reload, updateData } = useLoad(
    () => backend.prayerBoard(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/group/prayer",
  );
  const rows = state.status === "ready" ? state.data.requests : [];
  const comments = state.status === "ready" ? state.data.comments : null;
  const praying = usePraying(viewer, (change) => updateData((board) => ({ ...board, requests: change(board.requests) })));
  const addComment = commentPoster(viewer, group.groupId, updateData);
  const actions = usePrayerActions(group.groupId, updateData);
  const reports = usePrayerReports(group.name);
  useBlockChanges(refresh);
  const selection = useSelection<string>((id) => `/g/${group.groupId}/group/prayer/${id}` as Href);

  // Coming back from Add request or a request's page shows what changed there.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) refresh();
      seen.current = true;
    }, [refresh]),
  );

  const shown = rows.filter(
    (row) =>
      (filter === "mine" ? row.mine : filter === "answered" ? row.is_answered : true) && matchesPrayerSearch(row, query),
  );
  // A request the search or a filter hides leaves the pane too, but not while its answered status is saving:
  // a failed save brings it back, and the comment draft must survive that.
  const open =
    shown.find((row) => row.id === selection.selected) ??
    rows.find((row) => row.id === selection.selected && actions.savingAnswered(row.id)) ??
    null;
  const stacked = useStacked();

  return (
    <>
      <Stack.Screen options={{ title: "Prayer" }} />
      <Stack.SearchBar
        {...searchColors}
        placeholder="Search requests…"
        hideWhenScrolling={false}
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <Screen onRefresh={refresh} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          Post a request with your name or anonymously.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add a prayer request"
          onPress={() => router.push(`/g/${group.groupId}/group/prayer/new` as Href)}
          style={({ pressed }) => [cardStyles.card, styles.composer, adaptiveRowStyle(stacked), pressed && cardStyles.pressed]}
          testID="prayer-add"
        >
          <Avatar initials={(viewer.preferredName || viewer.firstName || "?").slice(0, 1).toUpperCase()} size={36} />
          <Text variant="body" color={colors.muted} style={styles.prompt}>
            What can we pray with you about?
          </Text>
        </Pressable>
        <Segmented options={FILTERS} value={filter} onChange={setFilter} />
        {state.status === "loading" ? <Loading label="Loading prayer requests" /> : null}
        {state.status === "failed" ? <Failed what="prayer requests" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && shown.length === 0 ? <Empty message={query.trim() ? "No requests to show." : EMPTY[filter]} /> : null}
        {shown.length > 0 || open ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a request to see it here."
            list={shown.map((request) => (
              <PrayerCard
                key={request.id}
                request={request}
                zone={viewer.timeZone}
                selected={request.id === selection.selected}
                busy={praying.busy(request.id)}
                onTogglePraying={() => praying.toggle(request)}
                onPress={() => selection.open(request.id)}
                comments={comments?.[request.id]?.length}
              />
            ))}
            detail={
              open ? (
                <DetailPane>
                  <PrayerDetail
                    request={open}
                    zone={viewer.timeZone}
                    busy={praying.busy(open.id)}
                    onTogglePraying={() => praying.toggle(open)}
                    comments={comments && (comments[open.id] ?? [])}
                    onComment={(comment) => addComment(open.id, comment)}
                    onDeleteComment={actions.deleteComment}
                    onReportComment={reports.reportComment}
                    actions={
                      <PrayerActions
                        request={open}
                        placement="inline"
                        onToggleAnswered={() => void actions.toggleAnswered(open)}
                        onReport={() => reports.reportRequest(open)}
                        onDelete={() => actions.deleteRequest(open, () => selection.clearIf(open.id))}
                      />
                    }
                  />
                </DetailPane>
              ) : null
            }
          />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  composer: { gap: space.md, minHeight: MIN_TARGET + 16 },
  prompt: adaptiveText,
});
