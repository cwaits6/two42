import { Stack, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";

import type { OwnHousehold, OwnProfile } from "@/data/types";
import { useGroup } from "@/member/GroupContext";
import { householdForm, householdUpdate, phoneChoices, SHARED_PHONE, type HouseholdForm } from "@/screens/householdForm";
import { useOwnProfile } from "@/screens/useOwnProfile";
import { backend } from "@/services";
import { colors } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Screen } from "@/ui/Screen";
import { Empty, Failed, Loading } from "@/ui/States";
import { Text } from "@/ui/Text";

function Form({ household, profile }: { household: OwnHousehold; profile: OwnProfile }) {
  const { viewer } = useGroup();
  const router = useRouter();
  const [form, setForm] = useState<HouseholdForm>(() => householdForm(household));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const choices = phoneChoices(household, profile);
  const field = (key: Exclude<keyof HouseholdForm, "phone_choice">, label: string, extra: object = {}) => (
    <Field label={label} value={form[key]} onChangeText={(value) => setForm({ ...form, [key]: value })} {...extra} />
  );

  async function save() {
    const result = householdUpdate(form, household, viewer.userId);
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
    if (saved.ok) router.back();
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
                  <SymbolView name="checkmark" size={18} tintColor={chosen ? colors.clayText : "transparent"} />
                }
              />
            );
          })}
        </RowGroup>
      ) : null}
      {form.phone_choice === SHARED_PHONE ? (
        <Card>{field("phone_home", choices.length > 1 ? "Home phone" : "Shared home phone", { keyboardType: "phone-pad" })}</Card>
      ) : null}
      <Card>
        <Text variant="heading">Address</Text>
        {field("address_line1", "Street address", { autoComplete: "street-address" })}
        {field("address_line2", "Apt / unit")}
        {field("city", "City")}
        {field("state", "State", { autoCapitalize: "characters", maxLength: 2 })}
        {field("postal_code", "ZIP", { keyboardType: "number-pad" })}
      </Card>
      <Text variant="caption" color={colors.muted}>
        * Required
      </Text>
      {error ? (
        <Text variant="callout" color={colors.danger} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button label="Save household" busy={busy} onPress={save} />
    </>
  );
}

export default function EditHousehold() {
  const { state, reload } = useOwnProfile("/household/edit");
  const household = state.status === "ready" ? state.data?.household : null;
  const profile = state.status === "ready" ? state.data?.profile : null;
  return (
    <>
      <Stack.Screen options={{ title: "Edit household" }} />
      <Screen>
        {state.status === "loading" ? <Loading rows={2} label="Loading your household" /> : null}
        {state.status === "failed" ? <Failed what="your household" reference={state.reference} onRetry={reload} /> : null}
        {state.status === "ready" && !household?.canEdit ? (
          <Empty message="The household’s primary member or spouse edits these details." />
        ) : null}
        {household?.canEdit && profile ? <Form household={household} profile={profile} /> : null}
      </Screen>
    </>
  );
}
