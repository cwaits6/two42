import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { HouseholdPersonRow } from "@/data/householdMembers";

import type { OwnHousehold } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { askToRemove } from "@/screens/askToRemove";
import {
  householdSurname,
  NEW_PERSON_RELATIONSHIPS,
  newHouseholdPerson,
  newPersonForm,
  NO_GRADE,
  type NewPersonErrors,
  type NewPersonForm,
} from "@/screens/householdForm";
import { useHoldForm } from "@/screens/useHoldForm";
import { useInvalidFocus } from "@/screens/useInvalidFocus";
import { useShortCell } from "@/screens/useShortCell";
import { becomesChild, editedHouseholdPerson, editPersonForm, relabelToChildLoss } from "@/screens/householdPersonForm";
import { backend } from "@/services";
import { GRADES, gradeLabel } from "@/shared/grade";
import { isChildWithoutAccount } from "@/shared/household";
import { dayKey } from "@/shared/zone";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Segmented } from "@/ui/Segmented";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const GRADE_OPTIONS = [
  { value: NO_GRADE, label: "No grade" },
  ...GRADES.map((grade) => ({ value: String(grade), label: gradeLabel(grade) })),
];

const FIELD_ORDER = ["first_name", "last_name", "preferred_name", "birth_month", "birth_day", "birth_year"] as const;

/** The church's calendar date as a local-midnight Date, which grades are counted from. */
function churchToday(zone: string): Date {
  const [year, month, day] = dayKey(new Date().toISOString(), zone).split("-").map(Number);
  return new Date(year, month - 1, day);
}

/**
 * The form for someone listed in the household without an account: a new
 * person, or with `person` an edit of one already there.
 */
export function HouseholdPersonForm({
  household,
  person,
  onDone,
}: {
  household: OwnHousehold;
  person?: HouseholdPersonRow;
  onDone: () => void;
}) {
  const colors = useColors();
  const viewer = useViewer();
  // One date for the whole edit: a grade read before the August rollover and saved after it would
  // otherwise count as changed and store a year later.
  const [today] = useState(() => churchToday(viewer.timeZone));
  const [form, setForm] = useState<NewPersonForm>(() =>
    person ? editPersonForm(person, household, today) : newPersonForm(household),
  );
  const [errors, setErrors] = useState<NewPersonErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useHoldForm(busy);
  const { inputRef, focusFirst } = useInvalidFocus(FIELD_ORDER);
  const shortCell = useShortCell();
  const surname = householdSurname(household);
  const child = isChildWithoutAccount({ relationship: form.relationship, listed_as_adult: person?.listed_as_adult });
  const set =
    <K extends keyof NewPersonForm>(key: K) =>
    (value: NewPersonForm[K]) =>
      setForm({ ...form, [key]: value });
  const field = (key: keyof NewPersonErrors & keyof NewPersonForm, label: string, extra: object = {}) => (
    <Field ref={inputRef(key)} label={label} value={form[key] as string} onChangeText={set(key)} error={errors[key]} {...extra} />
  );

  async function write(next: Parameters<typeof backend.addHouseholdPerson>[1]) {
    setBusy(true);
    const saved = person ? await backend.saveHouseholdPerson(person.id, next) : await backend.addHouseholdPerson(household.id, next);
    setBusy(false);
    if (saved.ok) onDone();
    else setFailure(saved.message);
  }

  async function save() {
    const result = person ? editedHouseholdPerson(form, person, household, today) : newHouseholdPerson(form, household, today);
    if ("errors" in result) {
      setErrors(result.errors);
      focusFirst(result.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    const name = result.person.first_name;
    if (person && becomesChild(person, result.person.relationship)) {
      // A save that might delete an invite can't go ahead unconfirmed, so a failed read stops it.
      setBusy(true);
      const loss = await backend.hasOpenInvite(viewer, person.id).then(
        (hasInvite) => ({ sentence: relabelToChildLoss(person, hasInvite, name) }),
        () => null,
      );
      setBusy(false);
      if (!loss) {
        setFailure(`Couldn't save ${name}. Try again.`);
        return;
      }
      if (loss.sentence) {
        askToRemove(`Change ${name} to Child?`, loss.sentence, "Change to Child", () => void write(result.person));
        return;
      }
    }
    await write(result.person);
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
          <View style={[styles.cell, shortCell]}>{field("birth_month", "Month", { keyboardType: "number-pad" })}</View>
          <View style={[styles.cell, shortCell]}>{field("birth_day", "Day", { keyboardType: "number-pad" })}</View>
          {child ? null : (
            <View style={[styles.cell, shortCell]}>{field("birth_year", "Year", { keyboardType: "number-pad" })}</View>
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
      <Button label={person ? "Save" : "Add to household"} busy={busy} onPress={() => void save()} testID="save-household-person" />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
