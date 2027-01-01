import { Stack, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native";

import type { LessonSeries } from "@/data/lessons";
import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { validateSeries, type SeriesDraft } from "@/shared/lessonDraft";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { alertWords } from "@/ui/alertWords";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";
import { stay, useFormBack } from "@/ui/useFormBack";

import { managesLessons } from "./lessonRules";
import { lessonSession } from "./lessonSession";
import { useAfterLessonsDelete } from "./lessonsPlace";

function Form({ series, fromSeriesPage }: { series: LessonSeries | null; fromSeriesPage: boolean }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const afterDelete = useAfterLessonsDelete();
  const [draft, setDraft] = useState<SeriesDraft>({ name: series?.name ?? "", teacher: series?.teacher ?? "" });
  const [isPast, setIsPast] = useState(series?.is_archived ?? false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const busy = pending !== null;
  // The header button stays live for a tap that lands before it shows as disabled.
  const sending = useRef(false);
  const title = series ? "Edit series" : "Add series";

  useFormBack(busy ? stay : null);
  useReadOutOnAndroid(failure);

  async function submit() {
    if (sending.current) return;
    const found = validateSeries(draft);
    setError(found.name ?? null);
    setFailure(null);
    if (found.name) return;
    sending.current = true;
    setPending("save");
    const result = series
      ? await backend.saveSeries(viewer, group.groupId, series.id, draft, isPast)
      : await backend.addSeries(viewer, group.groupId, draft);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    lessonSession.wrote(group.groupId, { kind: "success", text: series ? "Series saved." : "Series added." });
    back();
  }

  function confirmDelete() {
    if (!series || sending.current) return;
    Alert.alert(...alertWords(`Delete ${series.name}?`, "Its lessons stay, but no longer belong to a series.", "Delete series"), [
      { text: "Cancel", style: "cancel" },
      { text: "Delete series", style: "destructive", onPress: () => void remove(series.id) },
    ], { cancelable: true });
  }

  async function remove(id: string) {
    if (sending.current) return;
    sending.current = true;
    setPending("delete");
    setFailure(null);
    const result = await backend.deleteSeries(viewer, group.groupId, id);
    if (!result.ok) {
      sending.current = false;
      setPending(null);
      setFailure(result.message);
      return;
    }
    const landsOn = fromSeriesPage ? afterDelete() : undefined;
    lessonSession.wrote(group.groupId, { kind: "success", text: "Series deleted." }, landsOn);
    // The series' own page may be beneath the form, and it is gone.
    back(landsOn);
  }

  return (
    <>
      <Stack.Screen options={{ title, gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          variant="done"
          disabled={busy}
          accessibilityLabel={series ? "Save series" : "Add series"}
          onPress={() => void submit()}
        >
          {series ? "Save" : "Add"}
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
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="series-failure">
            {failure}
          </Text>
        ) : null}
        <Card style={styles.card}>
          <Field
            label="Series name *"
            value={draft.name}
            onChangeText={(name) => {
              setDraft((prev) => ({ ...prev, name }));
              setError(null);
            }}
            error={error}
            editable={!busy}
            autoFocus={!series}
            testID="series-name"
          />
          <Field
            label="Teacher"
            value={draft.teacher}
            onChangeText={(teacher) => setDraft((prev) => ({ ...prev, teacher }))}
            editable={!busy}
            testID="series-teacher"
          />
          {series ? (
            <SwitchRow
              label="Past series"
              detail="Lists it under Past series on the Lessons page."
              value={isPast}
              onChange={setIsPast}
              disabled={busy}
              testID="series-past"
            />
          ) : null}
          <Text variant="caption" color={colors.muted}>
            * Required
          </Text>
        </Card>
        {series ? (
          <Button
            kind="danger"
            label="Delete series"
            busy={pending === "delete"}
            disabled={busy}
            onPress={confirmDelete}
            testID="series-delete"
          />
        ) : null}
      </Screen>
    </>
  );
}

/** Add series, or Edit series when `id` is given, for whoever manages lessons. `fromSeriesPage` when the series' own page is beneath. */
export function SeriesForm({ id, fromSeriesPage = false }: { id?: string; fromSeriesPage?: boolean }) {
  const { viewer, group } = useGroup();
  const router = useRouter();
  const manages = managesLessons(group);
  const { state, reload } = useLoad(
    () => (id && manages ? backend.seriesForEdit(viewer, group.groupId, id) : Promise.resolve(null)),
    [group.groupId, id ?? null, manages],
    "/g/[groupId]/lessons/series/[id]/edit",
  );
  const title = id ? "Edit series" : "Add series";
  const ready = state.status === "ready" && manages && (!id || !!state.data);
  if (state.status === "ready" && ready) return <Form series={state.data} fromSeriesPage={fromSeriesPage} />;
  return (
    <>
      <Stack.Screen options={{ title }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <FormTitle title={title} />
        {state.status === "loading" ? <Loading rows={2} label="Loading the series" /> : null}
        {state.status === "failed" ? <Failed what="this series" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? (
          <Empty message="This series isn’t available. It may have been deleted." />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.lg },
  pending: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
