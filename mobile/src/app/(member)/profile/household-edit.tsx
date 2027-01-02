import { Stack, useRouter } from "expo-router";
import { Icon } from "@/ui/Icon";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { HouseholdUpdate, OwnHousehold, OwnProfile } from "@/data/types";
import { useViewer } from "@/member/MemberContext";
import { householdForm, householdUpdate, phoneChoices, SHARED_PHONE, type HouseholdForm } from "@/screens/householdForm";
import { RecordsNote } from "@/screens/RecordsNote";
import { showMessage } from "@/screens/showMessage";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { useShortCell } from "@/screens/useShortCell";
import { useCloseForm } from "@/screens/useCloseForm";
import { useHoldForm } from "@/screens/useHoldForm";
import { backend } from "@/services";
import { FIELD_COLUMNS } from "@/shared/recordsCopy";
import { HOUSEHOLD_FIELD_COLUMNS } from "@/shared/recordsHouseholds";
import { recordsLabel } from "@/shared/recordsLabels";
import type { ProfileRecords } from "@/shared/recordsTypes";
import { formatPhone } from "@/shared/sanitize";
import { useLoad } from "@/shared/useLoad";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";
import { pageTitle } from "@/ui/pageTitle";

type HouseholdDetail = "address" | "phone_home" | "anniversary";
const DETAIL_COLUMNS: Record<HouseholdDetail, readonly string[]> = { ...HOUSEHOLD_FIELD_COLUMNS, anniversary: FIELD_COLUMNS.anniversary };

function Form({
  household,
  profile,
  records,
  onRestored,
}: {
  household: OwnHousehold;
  profile: OwnProfile;
  records: ProfileRecords | null;
  onRestored: () => void;
}) {
  const colors = useColors();
  const viewer = useViewer();
  const router = useRouter();
  const close = useCloseForm();
  const [form, setForm] = useState<HouseholdForm>(() => householdForm(household));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  useHoldForm(busy || restoring);
  // What the form started from: a restored detail joins it, so the next save doesn't send it again.
  const [base, setBase] = useState(household);
  const shortCell = useShortCell();
  const choices = phoneChoices(household, profile);
  const field = (key: Exclude<keyof HouseholdForm, "phone_choice">, label: string, extra: object = {}) => (
    <Field label={label} value={form[key]} onChangeText={(value) => setForm({ ...form, [key]: value })} {...extra} />
  );

  // Writing the church's value back is enough: the database marks the detail as from the church's records again.
  async function restoreChurchValue(detail: HouseholdDetail) {
    const label = recordsLabel(records, detail);
    if (busy || label?.kind !== "changed" || !label.churchValue) return;
    const church = Object.fromEntries(
      DETAIL_COLUMNS[detail].map((column) => [column, label.churchValue?.[column] == null ? "" : String(label.churchValue[column])]),
    );
    setRestoring(true);
    setError(null);
    const saved = await backend.saveHousehold(viewer, household.id, church as HouseholdUpdate);
    setRestoring(false);
    if (!saved.ok) {
      setError("Couldn't use your church's value. Try again.");
      return;
    }
    const shown = detail === "phone_home" ? { phone_home: formatPhone(church.phone_home) || church.phone_home } : church;
    // Functional, so an edit made to another field while the write was in flight is kept.
    setForm((draft) => ({ ...draft, ...shown }));
    setBase((was) => ({
      ...was,
      ...(label.churchValue as Partial<OwnHousehold>),
      // The web app drops a spouse's mobile as the household phone when a home number is written.
      ...(detail === "phone_home" && church.phone_home ? { phone_profile_id: null } : {}),
    }));
    showMessage("Your church's value is back.");
    onRestored();
  }
  const note = (detail: HouseholdDetail) => (
    <RecordsNote records={records} field={detail} onUseChurchValue={restoreChurchValue} busy={busy || restoring} />
  );

  async function save() {
    const result = householdUpdate(form, base, viewer.userId);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    if (Object.keys(result.update).length === 0) {
      router.back();
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await backend.saveHousehold(viewer, household.id, result.update);
    setBusy(false);
    if (saved.ok) close();
    else setError(saved.message);
  }

  return (
    <>
      <Card>{field("family_name", "Household name *")}</Card>
      {choices.length > 1 ? (
        <RowGroup title="Household phone">
          {choices.map((choice) => {
            const chosen = form.phone_choice === choice.value;
            return (
              <Row
                key={choice.value}
                label={choice.label}
                selected={chosen}
                onPress={() => setForm({ ...form, phone_choice: choice.value })}
                trailing={
                  <Icon name="check" size={18} tintColor={chosen ? colors.clayText : "transparent"} />
                }
              />
            );
          })}
        </RowGroup>
      ) : null}
      {form.phone_choice === SHARED_PHONE ? (
        <Card>
          {field("phone_home", choices.length > 1 ? "Home phone" : "Shared home phone", { keyboardType: "phone-pad" })}
          {note("phone_home")}
        </Card>
      ) : null}
      <Card>
        <Text variant="heading">Address</Text>
        {field("address_line1", "Street address", { autoComplete: "street-address" })}
        {field("address_line2", "Apt / unit")}
        {field("city", "City")}
        {field("state", "State", { autoCapitalize: "characters", maxLength: 2 })}
        {field("postal_code", "ZIP", { keyboardType: "number-pad" })}
        {note("address")}
      </Card>
      <Card>
        <Text variant="heading">Anniversary</Text>
        <View style={styles.row}>
          <View style={[styles.cell, shortCell]}>{field("anniversary_month", "Month", { keyboardType: "number-pad" })}</View>
          <View style={[styles.cell, shortCell]}>{field("anniversary_day", "Day", { keyboardType: "number-pad" })}</View>
          <View style={[styles.cell, shortCell]}>{field("anniversary_year", "Year", { keyboardType: "number-pad" })}</View>
        </View>
        <Text variant="caption" color={colors.muted}>
          The year is optional.
        </Text>
        {note("anniversary")}
      </Card>
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
      {error ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button label="Save household" busy={busy} disabled={restoring} onPress={() => void save()} />
    </>
  );
}

export default function EditHousehold() {
  const viewer = useViewer();
  const { state, reload } = useOwnProfile("/household/edit");
  const household = state.status === "ready" ? state.data?.household : null;
  const householdId = household?.canEdit ? household.id : null;
  // The labels only say where a detail came from, so the form opens without them when they can't be read.
  const labels = useLoad<ProfileRecords | null>(
    () => (householdId ? backend.ownHouseholdRecords(viewer, householdId) : Promise.resolve(null)),
    [householdId],
    "/household/edit",
  );
  const records = labels.state.status === "ready" ? labels.state.data : null;
  const profile = state.status === "ready" ? state.data?.profile : null;
  return (
    <>
      <Stack.Screen options={pageTitle("Edit household")} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit && profile ? (
          <Form household={household} profile={profile} records={records} onRestored={labels.refresh} />
        ) : null}
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
