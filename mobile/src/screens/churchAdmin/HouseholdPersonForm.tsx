import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import type { ChurchHouseholdDetail, ListedPerson, ListedPersonInput } from "@/data/churchHouseholdsBackend";
import { useViewer } from "@/member/MemberContext";
import { relabelToChildLoss } from "@/screens/householdPersonForm";
import { useInvalidFocus } from "@/screens/useInvalidFocus";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";
import { isChildWithoutAccount } from "@/shared/household";
import { useLoad } from "@/shared/useLoad";
import { colors, space } from "@/theme/tokens";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Screen } from "@/ui/Screen";
import { Segmented } from "@/ui/Segmented";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

import { AdminOnly } from "./AdminOnly";
import { householdNotice } from "./householdNotice";
import {
  asksBirthYear,
  LISTED_RELATIONSHIPS,
  listedPersonFormOf,
  listedPersonInput,
  type ListedPersonErrors,
  type ListedPersonForm,
} from "./householdRules";

const ROUTE = "/profile/admin/households/person";
const FIELD_ORDER = ["first_name", "last_name", "birth_month", "birth_day", "birth_year"] as const;

function Form({ householdId, person }: { householdId: string; person: ListedPerson | null }) {
  const viewer = useViewer();
  const router = useRouter();
  const [form, setForm] = useState<ListedPersonForm>(() => listedPersonFormOf(person));
  const [errors, setErrors] = useState<ListedPersonErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { inputRef, focusFirst } = useInvalidFocus(FIELD_ORDER);
  const withYear = asksBirthYear(form, person);
  const child = !withYear;

  const set =
    <K extends keyof ListedPersonForm>(key: K) =>
    (value: ListedPersonForm[K]) => {
      setForm((now) => ({ ...now, [key]: value }));
      setErrors(({ [key as keyof ListedPersonErrors]: _stale, ...rest }) => rest);
      setFailure(null);
    };
  const field = (key: (typeof FIELD_ORDER)[number], label: string, extra: object = {}) => (
    <Field ref={inputRef(key)} label={label} value={form[key]} onChangeText={set(key)} error={errors[key]} testID={`person-${key}`} {...extra} />
  );

  async function write(input: ListedPersonInput) {
    setBusy(true);
    const action = person ? `save ${input.first_name}` : `add ${input.first_name}`;
    const saved = await (person ? backend.saveListedPerson(person.id, input) : backend.addListedPerson(householdId, input)).catch(() => ({
      ok: false as const,
      message: failureMessage(action, "network"),
    }));
    setBusy(false);
    if (saved.ok) {
      householdNotice.leave({ ok: true, message: person ? `${input.first_name} saved.` : `${input.first_name} added.` });
      router.back();
      return;
    }
    if ("field" in saved && saved.field) {
      setErrors({ [saved.field]: saved.message });
      focusFirst({ [saved.field]: saved.message });
      return;
    }
    setFailure(saved.message);
  }

  async function save() {
    if (busy) return;
    const result = listedPersonInput(form, person);
    if ("errors" in result) {
      setErrors(result.errors);
      focusFirst(result.errors);
      return;
    }
    setErrors({});
    setFailure(null);
    const { input } = result;
    const becomesChild =
      person && isChildWithoutAccount({ relationship: input.relationship, claimed_profile_id: person.claimed_profile_id }) && !isChildWithoutAccount(person);
    if (person && becomesChild) {
      // A save that might delete an invite can't go ahead unconfirmed, so a failed read stops it.
      setBusy(true);
      const loss = await backend.hasOpenInvite(viewer, person.id).then(
        (hasInvite) => ({ sentence: relabelToChildLoss(person, hasInvite, input.first_name) }),
        () => null,
      );
      setBusy(false);
      if (!loss) {
        setFailure(failureMessage(`save ${input.first_name}`));
        return;
      }
      if (loss.sentence) {
        Alert.alert(`Change ${input.first_name} to Child?`, loss.sentence, [
          { text: "Cancel", style: "cancel" },
          { text: "Change to Child", style: "destructive", onPress: () => void write(input) },
        ]);
        return;
      }
    }
    await write(input);
  }

  return (
    <>
      {/* Closed mid-save, the save's own close would then dismiss the screen underneath. */}
      <Stack.Screen options={{ title: person ? `Edit ${person.first_name}` : "Add someone without an account", gestureEnabled: !busy }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={() => void save()}>
          {person ? "Save" : "Add"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Screen>
        <Text variant="callout" color={colors.muted}>
          Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone
          saves. Leave out anything you don’t want shown.
        </Text>
        {child ? (
          <Text variant="callout" color={colors.muted}>
            You don’t have to list a child. Anyone you leave out stays out of the directory. A child listed here can’t be invited
            to their own account, since accounts are for people signing up for themselves.
          </Text>
        ) : null}
        {failure ? (
          <Text variant="callout" color={colors.danger} accessibilityRole="alert" testID="person-form-failure">
            {failure}
          </Text>
        ) : null}
        <Card>
          {field("first_name", "First name *", { autoComplete: "off", autoFocus: !person })}
          {field("last_name", "Last name", { autoComplete: "off" })}
        </Card>
        <Card>
          <Text variant="heading">Relationship</Text>
          <Segmented options={LISTED_RELATIONSHIPS} value={form.relationship} onChange={set("relationship")} />
        </Card>
        <Card>
          <Text variant="heading">Birthday</Text>
          {person?.claimed_profile_id ? (
            <Text variant="callout" color={colors.muted}>
              The directory shows the birthday on {person.first_name}’s profile. Change that one in Edit member.
            </Text>
          ) : null}
          <View style={styles.row}>
            <View style={styles.cell}>{field("birth_month", "Month", { keyboardType: "number-pad", placeholder: "3" })}</View>
            <View style={styles.cell}>{field("birth_day", "Day", { keyboardType: "number-pad", placeholder: "14" })}</View>
            {withYear ? <View style={styles.cell}>{field("birth_year", "Year", { keyboardType: "number-pad" })}</View> : null}
          </View>
        </Card>
        <Text variant="caption" color={colors.muted}>
          * Required
        </Text>
      </Screen>
    </>
  );
}

function Loaded({ householdId, personId }: { householdId: string; personId?: string }) {
  const viewer = useViewer();
  const { state, reload } = useLoad<ChurchHouseholdDetail | null>(
    () => backend.adminHousehold(viewer, householdId),
    [householdId],
    ROUTE,
  );
  const detail = state.status === "ready" ? state.data : null;
  const person = personId ? (detail?.people.find((p) => p.id === personId) ?? null) : null;
  if (detail && (!personId || person)) return <Form householdId={householdId} person={person} />;
  return (
    <>
      <Stack.Screen options={{ title: personId ? "Edit" : "Add someone without an account" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading this household" /> : null}
        {state.status === "failed" ? <Failed what="this household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" ? (
          <Empty message={detail ? "They are no longer listed in this household." : "This household is no longer in your church."} />
        ) : null}
      </Screen>
    </>
  );
}

/** Add someone to a household without an account, or with `personId` edit them, through the web's routes. */
export function AdminHouseholdPersonForm({ householdId, personId }: { householdId: string; personId?: string }) {
  return (
    <AdminOnly>
      <Loaded householdId={householdId} personId={personId} />
    </AdminOnly>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
