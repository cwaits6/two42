import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native";

import type { LessonFormRead } from "@/data/lessonWrites";
import { useGroup } from "@/member/GroupContext";
import { ChoiceRows } from "@/screens/groupSettings/ChoiceRows";
import { dateKey, keyDate } from "@/screens/serving/teamSettingsDraft";
import { backend } from "@/services";
import {
  emptyLessonDraft,
  lessonDraftFrom,
  seriesItems,
  validateLesson,
  validateSeries,
  withAddedSeries,
  type LessonDraft,
  type LessonFieldErrors,
  type SeriesDraft,
  type SeriesOption,
} from "@/shared/lessonDraft";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import DatePicker from "@/ui/DatePicker";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { canEditLesson, managesLessons } from "./lessonRules";
import { lessonSession } from "./lessonSession";
import { useAfterLessonsDelete } from "./lessonsPlace";

const EMPTY_SERIES: SeriesDraft = { name: "", teacher: "" };

/** The web's Add series dialog, inside the lesson form: the new series is listed and chosen, and the lesson's fields stay. */
function AddSeriesFields({
  onAdded,
  onClose,
  disabled,
  onSaving,
}: {
  onSaving: (saving: boolean) => void;
  onAdded: (series: SeriesOption) => void;
  onClose: () => void;
  disabled: boolean;
}) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const [draft, setDraft] = useState<SeriesDraft>(EMPTY_SERIES);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useReadOutOnAndroid(failure);

  async function add() {
    if (saving) return;
    const found = validateSeries(draft);
    setError(found.name ?? null);
    setFailure(null);
    if (found.name) return;
    setSaving(true);
    onSaving(true);
    const result = await backend.addSeries(viewer, group.groupId, draft);
    setSaving(false);
    onSaving(false);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    // The pages beneath list series too.
    lessonSession.wrote(group.groupId, null);
    onAdded(result.series);
  }

  return (
    <Card style={styles.card} testID="lesson-add-series">
      <Text variant="heading">Add series</Text>
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <Field
        label="Series name *"
        value={draft.name}
        onChangeText={(name) => {
          setDraft((prev) => ({ ...prev, name }));
          setError(null);
        }}
        error={error}
        editable={!saving && !disabled}
        autoFocus
        testID="lesson-new-series-name"
      />
      <Field
        label="Teacher"
        value={draft.teacher}
        onChangeText={(teacher) => setDraft((prev) => ({ ...prev, teacher }))}
        editable={!saving && !disabled}
        testID="lesson-new-series-teacher"
      />
      <Button label="Add series" busy={saving} disabled={disabled} onPress={() => void add()} testID="lesson-new-series-add" />
      <Button kind="plain" label="Cancel" disabled={saving || disabled} onPress={onClose} />
    </Card>
  );
}

function Form({ read, preselected }: { read: LessonFormRead; preselected?: string }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const afterDelete = useAfterLessonsDelete();
  const lesson = read.lesson;
  // Without the lessons permission, a lesson's creator edits it but adds no series and can't delete it.
  const canManage = managesLessons(group);
  const [form, setForm] = useState(() => ({
    draft: lesson ? lessonDraftFrom(lesson) : emptyLessonDraft(read.series, preselected),
    series: read.series,
  }));
  const [errors, setErrors] = useState<LessonFieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const [addingSeries, setAddingSeries] = useState(false);
  const busy = pending !== null;
  // Saving the lesson before the new series is chosen would post it under the old one.
  const [seriesSaving, setSeriesSaving] = useState(false);
  // The header button stays live for a tap that lands before it shows as disabled.
  const sending = useRef(false);
  const { draft } = form;

  const update = <K extends keyof LessonDraft>(key: K, value: LessonDraft[K]) => {
    setForm((prev) => ({ ...prev, draft: { ...prev.draft, [key]: value } }));
    if (key in errors) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  useFormBack(busy ? stay : null);
  useReadOutOnAndroid(failure);

  async function submit() {
    if (sending.current || seriesSaving) return;
    const found = validateLesson(draft);
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    sending.current = true;
    setPending("save");
    const result = lesson
      ? await backend.saveLesson(viewer, group.groupId, lesson.id, draft)
      : await backend.addLesson(viewer, group.groupId, draft);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    // Busy stays set through the close: a second tap would add it again.
    lessonSession.wrote(group.groupId, { kind: "success", text: lesson ? "Lesson saved." : "Lesson added." });
    back();
  }

  function confirmDelete() {
    if (!lesson || sending.current) return;
    Alert.alert(...alertWords(`Delete ${lesson.title}?`, "Its recording link and lesson summary go with it. This can't be undone.", "Delete lesson"), [
      { text: "Cancel", style: "cancel" },
      { text: "Delete lesson", style: "destructive", onPress: () => void remove(lesson.id) },
    ], { cancelable: true });
  }

  async function remove(id: string) {
    if (sending.current) return;
    sending.current = true;
    setPending("delete");
    setFailure(null);
    const result = await backend.deleteLesson(viewer, group.groupId, id);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    const landsOn = afterDelete();
    lessonSession.wrote(group.groupId, { kind: "success", text: "Lesson deleted." }, landsOn);
    // The lesson's own page may be beneath the form, and it is gone.
    back(landsOn);
  }

  const title = lesson ? "Edit lesson" : "Add lesson";
  const dateOn = draft.lecture_date !== "";
  return (
    <>
      {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || seriesSaving} accessibilityLabel="Save lesson" onPress={() => void submit()}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        <Text variant="callout" color={colors.muted}>
          {`Posting to ${group.name}`}
        </Text>
        {pending === "save" ? (
          <View style={styles.pending} accessible accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
            <ActivityIndicator color={colors.clayText} />
            <Text variant="callout" color={colors.muted}>
              Saving…
            </Text>
          </View>
        ) : null}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="lesson-failure">
            {failure}
          </Text>
        ) : null}
        <ChoiceRows
          title="Series"
          options={seriesItems(form.series)}
          value={draft.series_id}
          onChange={(value) => update("series_id", value)}
          disabled={busy}
          testID="lesson-series"
        />
        {canManage && !addingSeries ? (
          <Button kind="secondary" label="Add series" disabled={busy} onPress={() => setAddingSeries(true)} testID="lesson-open-add-series" />
        ) : null}
        {canManage && addingSeries ? (
          <AddSeriesFields
            disabled={busy}
            onSaving={setSeriesSaving}
            onClose={() => setAddingSeries(false)}
            onAdded={(added) => {
              setForm((prev) => withAddedSeries(prev, added));
              setAddingSeries(false);
            }}
          />
        ) : null}
        <Card style={styles.card}>
          <Field
            label="Title *"
            value={draft.title}
            onChangeText={(value) => update("title", value)}
            error={errors.title}
            editable={!busy}
            testID="lesson-title"
          />
          <Field
            label="Recording link *"
            value={draft.video_url}
            onChangeText={(value) => update("video_url", value)}
            error={errors.video_url}
            placeholder="https://youtube.com/watch?v=…"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            testID="lesson-video-url"
          />
          <SwitchRow
            label="Date"
            value={dateOn}
            disabled={busy}
            onChange={(on) => update("lecture_date", on ? dateKey(new Date()) : "")}
            testID="lesson-date-on"
          />
          {dateOn ? (
            <DatePicker
              testID="lesson-date"
              accessibilityLabel="Date"
              value={keyDate(draft.lecture_date, new Date())}
              mode="date"
              display="inline"
              disabled={busy}
              onValueChange={(_event, picked) => update("lecture_date", dateKey(picked))}
            />
          ) : null}
          <Field
            label="Description"
            value={draft.description}
            onChangeText={(value) => update("description", value)}
            placeholder="One or two sentences about the lesson"
            editable={!busy}
            multiline
            testID="lesson-description"
          />
          <Field
            label="Lesson summary"
            value={draft.summary}
            onChangeText={(value) => update("summary", value)}
            placeholder="What was taught, for anyone who missed it"
            editable={!busy}
            multiline
            testID="lesson-summary"
          />
          <Text variant="caption" color={colors.muted}>
            * Required
          </Text>
        </Card>
        {lesson && canManage ? (
          <Button
            kind="danger"
            label="Delete lesson"
            busy={pending === "delete"}
            disabled={busy}
            onPress={confirmDelete}
            testID="lesson-delete"
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Add lesson, or Edit lesson when `id` is given: the web form's fields, rules and words. */
export function LessonForm({ id, series }: { id?: string; series?: string }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const { state, reload } = useLoad(
    () => backend.lessonForm(viewer, group.groupId, id ?? null),
    [group.groupId, id ?? null],
    id ? "/g/[groupId]/lessons/[id]/edit" : "/g/[groupId]/lessons/new",
  );
  const title = id ? "Edit lesson" : "Add lesson";
  const allowed =
    state.status === "ready" &&
    (id ? !!state.data.lesson && canEditLesson(group, viewer.userId, state.data.lesson) : managesLessons(group));

  // The form never opens on a failed read: its blanks would read as saved values.
  if (state.status === "ready" && allowed) return <Form read={state.data} preselected={series} />;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the lesson form" /> : null}
        {state.status === "failed" ? (
          <Failed what={id ? "this lesson" : "the series list"} reference={state.reference} onRetry={reload} />
        ) : null}
        {state.status === "ready" ? <Empty message="This lesson isn’t available. It may have been deleted." /> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.lg },
  pending: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
