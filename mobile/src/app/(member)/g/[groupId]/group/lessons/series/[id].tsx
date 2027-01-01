import { Stack, useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { LessonDetail } from "@/screens/LessonDetail";
import { seriesPage } from "@/screens/lessonLibrary";
import { managesLessons } from "@/screens/lessons/lessonRules";
import { useRefreshOnLessonWrite } from "@/screens/lessons/lessonSession";
import { useLessonsBase } from "@/screens/lessons/lessonsPlace";
import { LessonRows } from "@/screens/LessonRow";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Card } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { useToolbarIcon } from "@/ui/Icon";
import { useMenuColors } from "@/ui/toolbarColors";

export default function SeriesScreen() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const menuColors = useMenuColors();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { viewer, group } = useGroup();
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.lessonSeries(viewer, group.groupId, id),
    [group.groupId, id],
    "/g/[groupId]/lessons/series/[id]",
  );
  const base = useLessonsBase();
  const selection = useSelection<string>((lessonId) => `${base}/${lessonId}` as Href);
  const [refreshes, setRefreshes] = useState(0);
  const refreshAll = () => {
    refresh();
    setRefreshes((n) => n + 1);
  };
  useRefreshOnLessonWrite(refreshAll);
  const router = useRouter();
  const read = state.status === "ready" ? state.data : null;
  const page = read ? seriesPage(read) : null;

  return (
    <>
      <Stack.Screen options={{ title: read?.series.name ?? "Series" }} />
      {read && managesLessons(group) ? (
        <Stack.Toolbar placement="right" {...menuColors}>
          <Stack.Toolbar.Menu icon={toolbarIcon("more")} accessibilityLabel="Series actions">
            <Stack.Toolbar.MenuAction
              icon={toolbarIcon("edit")}
              onPress={() =>
                router.push({ pathname: `${base}/series-form`, params: { id: read.series.id, from: "series" } } as Href)
              }
            >
              Edit series
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon={toolbarIcon("add")}
              onPress={() => router.push({ pathname: `${base}/lesson-form`, params: { series: read.series.id } } as Href)}
            >
              Add lesson
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      <Screen onRefresh={refreshAll} refreshing={refreshing} wide={selection.wide && !!page?.lessons?.length}>
        {state.status === "loading" ? <Loading label="Loading the series" /> : null}
        {state.status === "failed" ? <Failed what="this series" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !read ? (
          <Empty message="This series isn’t available. It may have been deleted." />
        ) : null}
        {page ? (
          <View style={styles.head}>
            {page.taughtBy ? (
              <Text variant="body" color={colors.subtle}>
                {page.taughtBy}
              </Text>
            ) : null}
            <Text variant="callout" color={colors.muted}>
              {page.meta}
            </Text>
          </View>
        ) : null}
        {read && read.lessons === null ? (
          <Failed what="the lessons in this series" reference={read.lessonsReference ?? ""} onRetry={reload} />
        ) : null}
        {page?.lessons?.length === 0 ? <Empty message="No lessons in this series yet." /> : null}
        {page?.lessons?.length ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a lesson to see it here."
            list={<LessonRows lessons={page.lessons} selected={selection.selected} onOpen={selection.open} />}
            detail={
              selection.selected ? (
                <DetailPane>
                  <Card>
                    <LessonDetail id={selection.selected} refreshes={refreshes} onOpenLesson={selection.open} />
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

const styles = StyleSheet.create({
  head: { gap: space.xs },
});
