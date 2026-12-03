import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { OwnHousehold } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import {
  householdSurname,
  NEW_PERSON_RELATIONSHIPS,
  newHouseholdPerson,
  newPersonForm,
  NO_GRADE,
  type NewPersonErrors,
  type NewPersonForm,
} from "@/screens/householdForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { GRADES, gradeLabel } from "@/shared/grade";
import { dayKey } from "@/shared/zone";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const GRADE_OPTIONS = [
  { value: NO_GRADE, label: "No grade" },
  ...GRADES.map((grade) => ({ value: String(grade), label: gradeLabel(grade) })),
];

/** The church's calendar date as a local-midnight Date, which grades are counted from. */
function churchToday(zone: string): Date {
  const [year, month, day] = dayKey(new Date().toISOString(), zone).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function Form({ household }: { household: OwnHousehold }) {
  const { viewer } = useGroup();
  const router = useRouter();
  const [form, setForm] = useState<NewPersonForm>(() => newPersonForm(household));
  const [errors, setErrors] = useState<NewPersonErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const surname = householdSurname(household);
  const child = form.relationship === "child";
  const set =
    <K extends keyof NewPersonForm>(key: K) =>
    (value: NewPersonForm[K]) =>
      setForm({ ...form, [key]: value });
  const field = (key: keyof NewPersonErrors & keyof NewPersonForm, label: string, extra: object = {}) => (
    <Field label={label} value={form[key] as string} onChangeText={set(key)} error={errors[key]} {...extra} />
  );

  async function save() {
    const result = newHouseholdPerson(form, household, churchToday(viewer.timeZone));
    if ("errors" in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    const saved = await backend.addHouseholdPerson(household.id, result.person);
    setBusy(false);
    if (saved.ok) router.back();
    else setFailure(saved.message);
  }

  return (
    <>
      <Text variant="callout" color={colors.muted}>
        Everything you add here shows in the directory, except a birth year, which can only go into a phone contact
        someone saves. Leave out anything you don’t want shown.
      </Text>
      {child ? (
        <Text variant="callout" color={colors.muted}>
          You don’t have to list a child. Anyone you leave out stays out of the directory. A child listed here can’t be
          invited to their own account, since accounts are for people signing up for themselves.
        </Text>
      ) : null}
      <Card>
        <Text variant="heading">Name</Text>
        {field("first_name", "First name *", { autoComplete: "off" })}
        {surname ? (
          <SwitchRow
            label={`Last name is different from the household’s (${surname})`}
            value={form.different_last_name}
            onChange={set("different_last_name")}
          />
        ) : null}
        {!surname || form.different_last_name ? field("last_name", "Last name", { autoComplete: "off" }) : null}
        {field("preferred_name", "Preferred name")}
      </Card>
      <Card>
        <Text variant="heading">Relationship</Text>
        <Segmented options={NEW_PERSON_RELATIONSHIPS} value={form.relationship} onChange={set("relationship")} />
        {child ? (
          <>
            <Text variant="label" color={colors.subtle}>
              Grade
            </Text>
            <Segmented options={GRADE_OPTIONS} value={form.grade} onChange={set("grade")} />
            <Text variant="caption" color={colors.muted}>
              Moves up on its own each August.
            </Text>
          </>
        ) : null}
      </Card>
      <Card>
        <Text variant="heading">Birthday</Text>
        <View style={styles.row}>
          <View style={styles.cell}>{field("birth_month", "Month", { keyboardType: "number-pad", placeholder: "3" })}</View>
          <View style={styles.cell}>{field("birth_day", "Day", { keyboardType: "number-pad", placeholder: "14" })}</View>
          {child ? null : (
            <View style={styles.cell}>{field("birth_year", "Year", { keyboardType: "number-pad" })}</View>
          )}
        </View>
      </Card>
      <Card>
        <SwitchRow
          label="Attends a group"
          detail="Turn this on if they come to a group themselves."
          value={form.is_class_member}
          onChange={set("is_class_member")}
        />
      </Card>
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
      {failure ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {failure}
        </Text>
      ) : null}
      <Button label="Add to household" busy={busy} onPress={save} />
    </>
  );
}

export default function AddPerson() {
  const { state, reload } = useOwnProfile("/household/add-person");
  const household = state.status === "ready" ? state.data?.household : null;
  return (
    <>
      <Stack.Screen options={{ title: "Add someone without an account" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit ? <Form household={household} /> : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
