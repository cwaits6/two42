import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { LessonDetail } from "@/screens/LessonDetail";
import { library, type Library } from "@/screens/lessonLibrary";
import { canEditLesson, managesLessons } from "@/screens/lessons/lessonRules";
import { lessonNoticeFor, lessonSession, useRefreshOnLessonWrite } from "@/screens/lessons/lessonSession";
import { useLessonsBase } from "@/screens/lessons/lessonsPlace";
import { Notice } from "@/screens/supperClub/Notice";
import { LessonPoster } from "@/screens/LessonPoster";
import { LessonRows } from "@/screens/LessonRow";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { useToolbarIcon } from "@/ui/Icon";
import { AddFab } from "@/ui/AddFab";

type Shown = "series" | "all" | "needs-summary";

const VIEWS: { value: Shown; label: string }[] = [
  { value: "series", label: "By series" },
  { value: "all", label: "All lessons" },
];

function MostRecent({
  latest,
  onOpen,
  onEdit,
}: {
  latest: NonNullable<Library["latest"]>;
  onOpen: () => void;
  /** Left out for anyone the web offers no Edit. */
  onEdit?: () => void;
}) {
  const colors = useColors();
  const { lesson, meta } = latest;
  return (
    <Card style={styles.latest}>
      <LessonPoster thumbnail={latest.thumbnail} onPress={onOpen} />
      <View style={styles.latestText}>
        <Text variant="eyebrow" color={colors.marigoldText}>
          MOST RECENT
        </Text>
        <Text variant="title">{lesson.title}</Text>
        {meta ? (
          <Text variant="callout" color={colors.muted}>
            {meta}
          </Text>
        ) : null}
        {lesson.description ? (
          <Text variant="body" color={colors.subtle}>
            {lesson.description}
          </Text>
        ) : null}
      </View>
      {lesson.summary ? (
        <View style={styles.latestText}>
          <Text variant="bodyStrong">Lesson summary</Text>
          <Text variant="body" numberOfLines={4}>
            {lesson.summary}
          </Text>
        </View>
      ) : null}
      <AdaptiveRow style={styles.actions}>
        <Button
          label="View lesson"
          accessibilityLabel={`View lesson ${lesson.title}`}
          onPress={onOpen}
          testID="view-latest-lesson"
          style={adaptiveText}
        />
        {onEdit ? (
          <Button
            kind="secondary"
            label="Edit"
            accessibilityLabel={`Edit ${lesson.title}`}
            onPress={onEdit}
            testID="edit-latest-lesson"
            style={adaptiveText}
          />
        ) : null}
      </AdaptiveRow>
    </Card>
  );
}

export default function Lessons() {
  const colors = useColors();
  const toolbarIcon = useToolbarIcon();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = useLessonsBase();
  const { state, refresh, refreshing, reload } = useLoad(
    () => backend.lessons(viewer, group.groupId),
    [group.groupId],
    "/g/[groupId]/lessons",
  );
  const selection = useSelection<string>((id) => `${base}/${id}` as Href);
  const [shown, setShown] = useState<Shown>("series");
  const [refreshes, setRefreshes] = useState(0);
  const refreshAll = () => {
    refresh();
    setRefreshes((n) => n + 1);
  };
  const openSeries = (id: string) => router.push(`${base}/series/${id}` as Href);
  const manages = managesLessons(group);
  const session = useRefreshOnLessonWrite(refreshAll);
  // A line from an earlier visit says nothing about this one.
  useEffect(() => () => lessonSession.say(null), []);
  const addLesson = () => router.push(`${base}/lesson-form` as Href);
  const addSeries = () => router.push(`${base}/series-form` as Href);
  const editLesson = (id: string) => router.push({ pathname: `${base}/lesson-form`, params: { id } } as Href);
  const page = state.status === "ready" && state.data.lessons.length > 0 ? library(state.data.lessons, state.data.series) : null;
  const views = manages && page ? [...VIEWS, { value: "needs-summary" as const, label: `Needs summary (${page.awaiting.length})` }] : VIEWS;
  const showing = shown === "needs-summary" && !manages ? "series" : shown;
  const latest = page?.latest ?? null;

  return (
    <>
      <Stack.Screen options={{ title: "Lessons" }} />
      {manages ? (
        Platform.OS === "android" ? (
          <AddFab
            label="Add"
            choices={[
              { label: "Add lesson", onPress: addLesson },
              { label: "Add series", onPress: addSeries },
            ]}
          />
        ) : (
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Menu icon={toolbarIcon("add")} accessibilityLabel="Add">
              <Stack.Toolbar.MenuAction icon={toolbarIcon("video")} onPress={addLesson}>
                Add lesson
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction icon={toolbarIcon("series")} onPress={addSeries}>
                Add series
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar>
        )
      ) : null}
      <Screen onRefresh={refreshAll} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          {`Recordings and lesson summaries from ${group.name}.`}
        </Text>
        <Notice notice={lessonNoticeFor(session, group.groupId)} />
        {manages ? (
          <RowGroup>
            <Row
              icon="series"
              label="Series"
              detail="Lessons grouped under one title and teacher."
              onPress={() => router.push(`${base}/series` as Href)}
              testID="lessons-manage-series"
            />
          </RowGroup>
        ) : null}
        {state.status === "loading" ? <Loading label="Loading lessons" /> : null}
        {state.status === "failed" ? <Failed what="lessons" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !page ? (
          <Empty message="No lessons yet." action={manages ? { label: "Add lesson", onPress: addLesson } : undefined} />
        ) : null}
        {page ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a lesson to see it here."
            list={
              <View style={styles.list}>
                {latest ? (
                  <MostRecent
                    latest={latest}
                    onOpen={() => selection.open(latest.lesson.id)}
                    onEdit={canEditLesson(group, viewer.userId, latest.lesson) ? () => editLesson(latest.lesson.id) : undefined}
                  />
                ) : null}
                <Segmented options={views} value={showing} onChange={setShown} />
                {showing === "all" ? (
                  <LessonRows lessons={page.all} selected={selection.selected} onOpen={selection.open} />
                ) : showing === "needs-summary" ? (
                  page.awaiting.length > 0 ? (
                    <LessonRows lessons={page.awaiting} selected={selection.selected} onOpen={selection.open} />
                  ) : (
                    <Empty message="Every lesson has a summary." />
                  )
                ) : (
                  <>
                    {page.currentSeries.map(({ series, detail, lessons }) => (
                      <View key={series.id} style={styles.section}>
                        <AdaptiveRow style={styles.sectionHead}>
                          <View style={adaptiveText}>
                            <Text variant="heading">{series.name}</Text>
                            <Text variant="callout" color={colors.muted}>
                              {detail}
                            </Text>
                          </View>
                          <Button
                            kind="secondary"
                            label="View series"
                            accessibilityLabel={`View series ${series.name}`}
                            onPress={() => openSeries(series.id)}
                          />
                        </AdaptiveRow>
                        <LessonRows lessons={lessons} selected={selection.selected} onOpen={selection.open} />
                      </View>
                    ))}
                    {page.standalone.length > 0 ? (
                      <View style={styles.section}>
                        <Text variant="heading">Other lessons</Text>
                        <LessonRows lessons={page.standalone} selected={selection.selected} onOpen={selection.open} />
                      </View>
                    ) : null}
                    {page.pastSeries.length > 0 ? (
                      <View style={styles.section}>
                        <Text variant="heading">Past series</Text>
                        <RowGroup>
                          {page.pastSeries.map((series) => (
                            <Row
                              key={series.id}
                              label={series.name}
                              detail={series.teacher ? `Taught by ${series.teacher}` : null}
                              accessibilityHint="Opens the series"
                              onPress={() => openSeries(series.id)}
                            />
                          ))}
                        </RowGroup>
                      </View>
                    ) : null}
                  </>
                )}
              </View>
            }
            detail={
              selection.selected ? (
                <DetailPane>
                  <Card>
                    <LessonDetail id={selection.selected} refreshes={refreshes} onOpenLesson={selection.open} onOpenSeries={openSeries} />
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
  list: { gap: space.xl },
  latest: { gap: space.md },
  latestText: { gap: space.xs },
  section: { gap: space.md },
  sectionHead: { gap: space.md },
  actions: { gap: space.md },
});
