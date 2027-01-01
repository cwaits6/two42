import { Stack, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import type { LessonRead } from "@/data/lessons";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { lessonPage, type Recording } from "./lessonLibrary";
import { canEditLesson } from "./lessons/lessonRules";
import { useRefreshOnLessonWrite } from "./lessons/lessonSession";
import { useLessonsBase } from "./lessons/lessonsPlace";
import { LessonPoster } from "./LessonPoster";
import { LessonRows } from "./LessonRow";
import { watchLesson } from "./watchLesson";

function RecordingCard({ recording }: { recording: Recording }) {
  const colors = useColors();
  if (recording.kind === "none")
    return (
      <Card style={styles.unavailable}>
        <Text variant="body" color={colors.muted}>
          Recording unavailable.
        </Text>
      </Card>
    );
  const watch = () => void watchLesson(recording);
  return (
    <Card style={styles.recording}>
      <LessonPoster thumbnail={recording.kind === "youtube" ? recording.thumbnail : null} onPress={watch} />
      {recording.kind === "youtube" ? (
        <Button label="Watch on YouTube" accessibilityHint="Opens YouTube" onPress={watch} testID="watch-lesson" />
      ) : (
        <Button label="Watch recording" accessibilityHint="Opens in a browser" onPress={watch} testID="watch-lesson" />
      )}
    </Card>
  );
}

export function LessonBody({
  read,
  onOpenLesson,
  onOpenSeries,
  onEdit,
}: {
  read: LessonRead;
  onOpenLesson: (id: string) => void;
  /** Left out where the series' own page is already the one open. */
  onOpenSeries?: (id: string) => void;
  /** Edit lesson under the heading, for whoever may edit it where the header isn't the lesson's own. */
  onEdit?: () => void;
}) {
  const colors = useColors();
  const { lesson, series } = read;
  const page = lessonPage(read);
  return (
    <View style={styles.body}>
      <View style={styles.heading}>
        <Text variant="title">{lesson.title}</Text>
        {lesson.description ? (
          <Text variant="body" color={colors.subtle}>
            {lesson.description}
          </Text>
        ) : null}
        {series && onOpenSeries ? (
          <Button
            kind="plain"
            label={series.name}
            accessibilityHint="Opens the series"
            onPress={() => onOpenSeries(series.id)}
            style={styles.seriesLink}
          />
        ) : series ? (
          <Text variant="bodyStrong" color={colors.subtle}>
            {series.name}
          </Text>
        ) : null}
        {page.meta ? (
          <Text variant="callout" color={colors.muted}>
            {page.meta}
          </Text>
        ) : null}
      </View>

      {onEdit ? (
        <Button
          kind="secondary"
          label="Edit lesson"
          accessibilityLabel={`Edit ${lesson.title}`}
          onPress={onEdit}
          style={styles.edit}
          testID="edit-lesson"
        />
      ) : null}

      <RecordingCard recording={page.recording} />

      <View style={styles.section}>
        <Text variant="heading">Lesson summary</Text>
        {lesson.summary ? (
          <Text variant="body" selectable>
            {lesson.summary}
          </Text>
        ) : (
          <Text variant="body" color={colors.muted}>
            No lesson summary yet.
          </Text>
        )}
      </View>

      {series && page.more.length > 0 ? (
        <View style={styles.section}>
          <AdaptiveRow style={styles.sectionHead} wrap>
            <View style={adaptiveText}>
              <Text variant="heading">{`More from ${series.name}`}</Text>
            </View>
            {onOpenSeries ? (
              <Button kind="secondary" label="View series" onPress={() => onOpenSeries(series.id)} testID="view-series" />
            ) : null}
          </AdaptiveRow>
          <LessonRows lessons={page.more} onOpen={onOpenLesson} />
        </View>
      ) : null}
    </View>
  );
}

/** Loads one lesson in the current group and shows it, or why it can't. */
export function LessonDetail({
  id,
  refreshes = 0,
  onOpenLesson,
  onOpenSeries,
  editInHeader = false,
}: {
  id: string;
  /** Counts the list's pulls to refresh, so a lesson open beside it refreshes with it. */
  refreshes?: number;
  onOpenLesson: (id: string) => void;
  onOpenSeries?: (id: string) => void;
  /** On the lesson's own page, Edit sits in the header; beside a list, it sits on the lesson. */
  editInHeader?: boolean;
}) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const base = useLessonsBase();
  const { state, reload, refresh } = useLoad(
    () => backend.lesson(viewer, group.groupId, id),
    [group.groupId, id],
    "/g/[groupId]/lessons/[id]",
  );
  useRefreshOnLessonWrite(refresh);
  const pulled = useRef(refreshes);
  useEffect(() => {
    if (pulled.current === refreshes) return;
    pulled.current = refreshes;
    refresh();
  }, [refreshes, refresh]);
  if (state.status === "loading") return <Loading rows={1} label="Loading the lesson" />;
  if (state.status === "failed") return <Failed what="this lesson" reference={state.reference} onRetry={reload} />;
  if (!state.data) return <Empty message="This lesson isn’t available. It may have been deleted." />;
  const read = state.data;
  const edit = canEditLesson(group, viewer.userId, read.lesson)
    ? () => router.push({ pathname: `${base}/lesson-form`, params: { id: read.lesson.id } } as Href)
    : undefined;
  return (
    <>
      {editInHeader && edit ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button accessibilityLabel="Edit lesson" onPress={edit}>
            Edit
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      <LessonBody read={read} onOpenLesson={onOpenLesson} onOpenSeries={onOpenSeries} onEdit={editInHeader ? undefined : edit} />
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl },
  heading: { gap: space.sm },
  seriesLink: { alignSelf: "flex-start", paddingHorizontal: 0 },
  edit: { alignSelf: "flex-start" },
  recording: { gap: space.md },
  unavailable: { alignItems: "center", paddingVertical: space.xl },
  section: { gap: space.md },
  sectionHead: { gap: space.md },
});
