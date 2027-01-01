import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useGroup } from "@/member/GroupContext";
import { backend } from "@/services";
import { changeRotation, settleTitle, type RotationDraft, type RotationValues } from "@/shared/rotationValues";
import { rotationDateStarts } from "@/shared/supperDates";
import {
  FORMAT_HELP,
  FORMAT_OPTIONS,
  isRepeatKind,
  isSupperFormat,
  LENGTH_OPTIONS,
  REPEAT_OPTIONS,
  WEEK_OF_MONTH_OPTIONS,
  WEEKDAY_OPTIONS,
} from "@/shared/supperLabels";
import { useBackWhileOpen } from "@/shared/useBackWhileOpen";
import { useLoad } from "@/shared/useLoad";
import { dayKey } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { FormTitle } from "@/ui/FormTitle";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "../ChoiceRows";
import { Failure, FormToolbar } from "../HostScreens";
import { supperSession } from "../supperSession";
import { DayField, openMenu, TimeField } from "./parts";
import { formSetup, rotationColumns, rotationErrors, type RotationErrors, type Setup } from "./rotationForm";

const ROUTE = "/g/[groupId]/group/supper-club/rotation-form";

/** Add rotation, Start next rotation (`fromId`) and Edit rotation (`rotationId`). */
export function RotationFormScreen(ids: { rotationId?: string; fromId?: string }) {
  const { viewer, group } = useGroup();
  const { state, reload } = useLoad(
    () => backend.supperRotationForm(viewer, group, ids),
    [group.groupId, ids.rotationId ?? null, ids.fromId ?? null],
    ROUTE,
  );
  const title = ids.rotationId ? "Edit rotation" : "Add rotation";
  const setup = state.status === "ready" ? formSetup(state.data, ids) : null;
  return (
    <>
      <Stack.Screen options={{ title }} />
      {setup ? (
        <RotationForm title={title} setup={setup} />
      ) : (
        <Screen>
          <FormTitle title={title} />
          {state.status === "loading" ? <Loading rows={3} label="Loading the rotation" /> : null}
          {state.status === "failed" ? (
            <Failed what={ids.fromId ? "the rotation to start from" : "this rotation"} reference={state.reference} onRetry={reload} />
          ) : null}
          {state.status === "ready" ? <Empty message="This rotation can't be changed any more." /> : null}
        </Screen>
      )}
    </>
  );
}

function RotationForm({ title, setup }: { title: string; setup: Setup }) {
  const colors = useColors();
  const { viewer, group } = useGroup();
  const router = useRouter();
  const back = useBackWhileOpen();
  const { locked, takenTitles } = setup;
  // Editing keeps the saved title whatever the dates do.
  const [draft, setDraft] = useState<RotationDraft>({ values: setup.initial, titleFollowsDates: !setup.rotationId });
  const [errors, setErrors] = useState<RotationErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const values = draft.values;
  const today = dayKey(new Date().toISOString(), viewer.timeZone);
  const set = <K extends keyof RotationValues>(key: K, value: RotationValues[K]) => {
    setDraft((d) => changeRotation(d, key, value, takenTitles));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  async function save() {
    const settled = settleTitle(draft, takenTitles);
    setDraft(settled);
    const found = rotationErrors(settled.values, locked);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSaving(true);
    setFailure(null);
    const row = rotationColumns(settled.values);
    if (setup.rotationId) {
      const result = await backend.supperRotationSave(
        viewer,
        setup.rotationId,
        locked ? { title: row.title, signup_closes_on: row.signup_closes_on, bring_list_enabled: row.bring_list_enabled } : row,
      );
      setSaving(false);
      if (!result.ok) return setFailure(result.message);
      supperSession.wrote({ kind: "success", text: "Rotation saved." });
      back();
      return;
    }
    const starts = rotationDateStarts(row, viewer.timeZone);
    const result = await backend.supperRotationAdd(viewer, group.groupId, row, setup.previous?.id ?? null, starts);
    setSaving(false);
    if (!result.ok) return setFailure(result.message);
    supperSession.wrote(
      result.datesAdded
        ? { kind: "success", text: "Rotation added." }
        : { kind: "error", text: "Rotation added, but its dates weren't. Add them on the next page." },
    );
    if (back()) router.push(`/g/${group.groupId}/group/supper-club/rotation/${result.rotationId}` as Href);
  }

  const weekday = WEEKDAY_OPTIONS.find((o) => o.value === values.weekday)?.label ?? "";

  return (
    <>
      <FormToolbar action={setup.rotationId ? "Save" : "Add"} disabled={saving} onAction={() => void save()} />
      <Screen>
        <FormTitle title={title} />
        {setup.subtitle ? <Text>{setup.subtitle}</Text> : null}
        <Card style={styles.group}>
          <Field
            label="Title"
            value={values.title}
            maxLength={80}
            editable={!saving}
            error={errors.title}
            onChangeText={(text) => set("title", text)}
            onBlur={() => setDraft((d) => settleTitle(d, takenTitles))}
            testID="rotation-title"
          />
          <Text variant="label" color={colors.subtle}>
            Format
          </Text>
          <ChoiceRows
            options={FORMAT_OPTIONS}
            value={values.format}
            disabled={locked || saving}
            onChange={(next) => isSupperFormat(next) && set("format", next)}
          />
          <Text variant="caption" color={colors.muted}>
            {FORMAT_HELP[values.format]}
          </Text>
        </Card>

        <Card style={styles.group}>
          <DayField
            label="Start date *"
            value={values.startsOn}
            start={today}
            error={errors.startsOn}
            disabled={locked || saving}
            onChange={(day) => set("startsOn", day)}
            testID="rotation-starts"
          />
          <Text variant="label" color={colors.subtle}>
            Length
          </Text>
          <Segmented
            options={LENGTH_OPTIONS as { value: "months" | "end"; label: string }[]}
            value={values.lengthMode}
            disabled={locked || saving}
            onChange={(next) => set("lengthMode", next)}
          />
          {values.lengthMode === "months" ? (
            <Field
              label="Number of months *"
              value={values.lengthMonths}
              keyboardType="number-pad"
              editable={!locked && !saving}
              error={errors.lengthMonths}
              onChangeText={(text) => set("lengthMonths", text)}
            />
          ) : (
            <DayField
              label="End date *"
              value={values.endsOn}
              start={values.startsOn || today}
              error={errors.endsOn}
              disabled={locked || saving}
              onChange={(day) => set("endsOn", day)}
            />
          )}
          <Text variant="label" color={colors.subtle}>
            How often
          </Text>
          <Segmented
            options={REPEAT_OPTIONS}
            value={values.repeatKind}
            disabled={locked || saving}
            onChange={(next) => isRepeatKind(next) && set("repeatKind", next)}
          />
          {values.repeatKind === "weeks" ? (
            <Field
              label="Every how many weeks *"
              value={values.repeatWeeks}
              keyboardType="number-pad"
              editable={!locked && !saving}
              error={errors.repeatWeeks}
              onChangeText={(text) => set("repeatWeeks", text)}
            />
          ) : (
            <>
              <Text variant="label" color={colors.subtle}>
                Which week
              </Text>
              <Segmented
                options={WEEK_OF_MONTH_OPTIONS}
                value={values.weekOfMonth}
                disabled={locked || saving}
                onChange={(next) => set("weekOfMonth", next)}
              />
            </>
          )}
          <RowGroup>
            <Row
              label="Day"
              detail={weekday}
              disabled={locked || saving}
              onPress={() =>
                openMenu(
                  "Day",
                  WEEKDAY_OPTIONS.map((o) => ({ label: o.label, selected: o.value === values.weekday, run: () => set("weekday", o.value) })),
                )
              }
            />
          </RowGroup>
          <TimeField
            label="Start time *"
            value={values.startTime}
            disabled={locked || saving}
            onChange={(time) => set("startTime", time)}
          />
        </Card>

        <Card style={styles.group}>
          <Text variant="bodyStrong">Table size</Text>
          <Text variant="caption" color={colors.muted}>
            How many people at a table, hosts included.
          </Text>
          <AdaptiveRow style={styles.sizes}>
            <View style={styles.size}>
              <Field
                label="Fewest *"
                value={values.sizeMin}
                keyboardType="number-pad"
                editable={!locked && !saving}
                error={errors.sizeMin}
                onChangeText={(text) => set("sizeMin", text)}
              />
            </View>
            <View style={styles.size}>
              <Field
                label="Most *"
                value={values.sizeMax}
                keyboardType="number-pad"
                editable={!locked && !saving}
                error={errors.sizeMax}
                onChangeText={(text) => set("sizeMax", text)}
              />
            </View>
          </AdaptiveRow>
        </Card>

        <Card style={styles.group}>
          <DayField
            label="Sign-ups close *"
            value={values.closesOn}
            start={today}
            error={errors.closesOn}
            disabled={saving}
            onChange={(day) => set("closesOn", day)}
            testID="rotation-closes"
          />
          <SwitchRow
            label="Hosts say what each guest brings"
            detail="Each guest sees what their party brings on the Supper club page."
            value={values.bringList}
            disabled={saving}
            onChange={(on) => set("bringList", on)}
          />
          {values.format === "new_tables" ? (
            <SwitchRow
              label="Let a host host two suppers in a row"
              value={values.backToBack}
              disabled={locked || saving}
              onChange={(on) => set("backToBack", on)}
            />
          ) : null}
        </Card>
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
        <Failure message={failure} />
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  sizes: { gap: space.md },
  size: { flexGrow: 1, flexBasis: 0 },
});
