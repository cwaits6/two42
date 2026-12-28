import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Platform } from "react-native";

import { useSetup } from "@/screens/setup/SetupContext";
import { DateFields } from "@/screens/setup/parts";
import { ADDABLE, addLabel, EMPTY_PERSON, personErrors, type PersonDraft, type SetupErrors } from "@/screens/setupForm";
import { titleCaseName } from "@/shared/sanitize";
import { useColors } from "@/theme/useColors";
import { BarTitle } from "@/ui/BarTitle";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

/** Adds someone to the draft; nothing is stored until setup finishes. */
export default function AddPerson() {
  const colors = useColors();
  const { relationship } = useLocalSearchParams<{ relationship: string }>();
  const { fields, addPerson } = useSetup();
  const router = useRouter();
  const [draft, setDraft] = useState<PersonDraft>(EMPTY_PERSON);
  const [errors, setErrors] = useState<SetupErrors>({});
  const choice = ADDABLE.find((option) => option.relationship === relationship);
  const child = choice?.relationship === "child";

  function add() {
    if (!choice) return;
    const found = personErrors(child ? { ...draft, birth_year: "" } : draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    addPerson(draft, choice.relationship);
    router.back();
  }

  return (
    <>
      <Stack.Screen options={{ title: addLabel(relationship), ...(Platform.OS === "android" && { headerTitle: BarTitle }) }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={add}>
          Add
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        {child ? (
          <Text variant="callout" color={colors.muted}>
            You don’t have to list a child. Anyone you leave out stays out of the directory. A child listed here can’t
            be invited to their own account, since accounts are for people signing up for themselves.
          </Text>
        ) : null}
        <Card>
          <Field
            label="First name *"
            value={draft.first_name}
            onChangeText={(first_name) => setDraft({ ...draft, first_name })}
            error={errors.first_name}
            autoComplete="off"
            autoFocus
            testID="setup-person-first-name"
          />
          <Field
            label="Last name"
            value={draft.last_name}
            onChangeText={(last_name) => setDraft({ ...draft, last_name })}
            error={errors.last_name}
            placeholder={titleCaseName(fields.last_name) ?? ""}
            autoComplete="off"
          />
        </Card>
        <Card>
          <Text variant="heading">Birthday</Text>
          <DateFields
            prefix="birth"
            value={{ month: draft.birth_month, day: draft.birth_day, year: draft.birth_year }}
            onChange={(date) => setDraft({ ...draft, birth_month: date.month, birth_day: date.day, birth_year: date.year })}
            errors={errors}
            hideYear={child}
          />
        </Card>
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      </Screen>
    </>
  );
}
