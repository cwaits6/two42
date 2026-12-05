import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { LessonDetail } from "@/screens/LessonDetail";
import { library, type Library } from "@/screens/lessonLibrary";
import { LessonPoster } from "@/screens/LessonPoster";
import { LessonRows } from "@/screens/LessonRow";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { DetailPane, ListDetail, useSelection } from "@/ui/ListDetail";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

type Shown = "series" | "all";

const VIEWS: { value: Shown; label: string }[] = [
  { value: "series", label: "By series" },
  { value: "all", label: "All lessons" },
];

function MostRecent({ latest, onOpen }: { latest: NonNullable<Library["latest"]>; onOpen: () => void }) {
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
      <Button
        label="View lesson"
        accessibilityLabel={`View lesson ${lesson.title}`}
        onPress={onOpen}
        testID="view-latest-lesson"
      />
    </Card>
  );
}

export default function Lessons() {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = `/g/${group.groupId}/group/lessons`;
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
  const page = state.status === "ready" && state.data.lessons.length > 0 ? library(state.data.lessons, state.data.series) : null;

  return (
    <>
      <Stack.Screen options={{ title: "Lessons" }} />
      <Screen onRefresh={refreshAll} refreshing={refreshing} wide={selection.wide}>
        <Text variant="callout" color={colors.muted}>
          {`Recordings and lesson summaries from ${group.name}.`}
        </Text>
        {state.status === "loading" ? <Loading label="Loading lessons" /> : null}
        {state.status === "failed" ? <Failed what="lessons" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !page ? <Empty message="No lessons yet." /> : null}
        {page ? (
          <ListDetail
            wide={selection.wide}
            placeholder="Choose a lesson to see it here."
            list={
              <View style={styles.list}>
                {page.latest ? <MostRecent latest={page.latest} onOpen={() => selection.open(page.latest!.lesson.id)} /> : null}
                <Segmented options={VIEWS} value={shown} onChange={setShown} />
                {shown === "all" ? (
                  <LessonRows lessons={page.all} selected={selection.selected} onOpen={selection.open} />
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
});
