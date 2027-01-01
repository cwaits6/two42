import { Stack, useRouter, type Href } from "expo-router";
import { showActionSheet } from "@/ui/actionSheet";
import { Icon, useToolbarIcon } from "@/ui/Icon";
import { Platform, Pressable, StyleSheet } from "react-native";

import type { ManagedSeries } from "@/data/lessonWrites";
import { useGroup } from "@/member/GroupContext";
import { Notice } from "@/screens/supperClub/Notice";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { MIN_TARGET } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { AddFab } from "@/ui/AddFab";

import { managesLessons } from "./lessonRules";
import { lessonNoticeFor, useRefreshOnLessonWrite } from "./lessonSession";
import { useLessonsBase } from "./lessonsPlace";

/** "Noah Sampleton · 3 lessons · Current series" */
export function seriesMeta(series: ManagedSeries): string {
  const count = `${series.lessonCount} ${series.lessonCount === 1 ? "lesson" : "lessons"}`;
  return [series.teacher, count, series.is_archived ? "Past series" : "Current series"].filter(Boolean).join(" · ");
}

/** The web's Series page: every series in the group, each with Add lesson and Edit, for whoever manages lessons. */
export function ManageSeries() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesLessons(group);
  const base = useLessonsBase();
  const { state, refresh, refreshing, reload } = useLoad(
    () => (manages ? backend.manageSeries(viewer, group.groupId) : Promise.resolve([])),
    [group.groupId, manages],
    "/g/[groupId]/lessons/series",
  );
  const session = useRefreshOnLessonWrite(refresh);
  const addSeries = () => router.push(`${base}/series-form` as Href);
  const addLesson = (series: ManagedSeries) =>
    router.push({ pathname: `${base}/lesson-form`, params: { series: series.id } } as Href);
  const edit = (series: ManagedSeries) => router.push({ pathname: `${base}/series-form`, params: { id: series.id } } as Href);

  function openMenu(series: ManagedSeries) {
    showActionSheet(
      { title: series.name, options: ["Add lesson", "Edit", "Cancel"], cancelButtonIndex: 2 },
      (chosen) => {
        if (chosen === 0) addLesson(series);
        else if (chosen === 1) edit(series);
      },
    );
  }

  const list = state.status === "ready" ? state.data : null;
  return (
    <>
      <Stack.Screen options={{ title: "Series" }} />
      {manages ? (
        Platform.OS === "android" ? (
          <AddFab label="Add series" onPress={addSeries} />
        ) : (
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button icon={toolbarIcon("add")} accessibilityLabel="Add series" onPress={addSeries} />
          </Stack.Toolbar>
        )
      ) : null}
      <Screen onRefresh={refresh} refreshing={refreshing}>
        <Text variant="callout" color={colors.muted}>
          Lessons grouped under one title and teacher.
        </Text>
        <Notice notice={lessonNoticeFor(session, group.groupId)} />
        {!manages ? <Empty message="This page isn’t available." /> : null}
        {state.status === "loading" ? <Loading label="Loading series" /> : null}
        {state.status === "failed" ? <Failed what="series" reference={state.reference} onRetry={reload} /> : null}
        {manages && list?.length === 0 ? <Empty message="No series yet." action={{ label: "Add series", onPress: addSeries }} /> : null}
        {list && list.length > 0 ? (
          <RowGroup>
            {list.map((series) => (
              <Row
                key={series.id}
                testID={`manage-series-${series.id}`}
                label={series.name}
                detail={seriesMeta(series)}
                trailing={
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Actions for ${series.name}`}
                    onPress={() => openMenu(series)}
                    onLongPress={() => openMenu(series)}
                    style={({ pressed }) => [styles.more, pressed && styles.morePressed]}
                    testID={`manage-series-menu-${series.id}`}
                  >
                    <Icon name="more" size={20} tintColor={colors.clayText} />
                  </Pressable>
                }
                onPress={() => edit(series)}
                accessibilityHint="Opens Edit series"
                action={{ label: `Actions for ${series.name}`, onPress: () => openMenu(series) }}
              />
            ))}
          </RowGroup>
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  more: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  morePressed: { opacity: 0.6 },
});
